import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@langchain/langgraph", async (orig) => ({ ...((await orig()) as object), interrupt: vi.fn(() => ({ decision: "reject" })) }));
import { interrupt } from "@langchain/langgraph";
import { resetDbForTests } from "@/store/db";
import { listEventsAfter } from "@/store/events";
import { createMission, getFit, getMission, latestPlans, overrideFit } from "@/store/missions";
import { listStakeholders, setRelationshipStatus, setStakeholderEmail, upsertStakeholder } from "@/store/people";
import { updateMission } from "@/store/missions";
import { insertStep, listTouches, saveBrief } from "@/store/steps";
import { applyPlanOps, resolveProposal, sellerApproveSequence, sellerApproveTouch } from "@/agent/path";
import { listActions, listDraftsPausedBySystem, listHumanTasks, setHumanTaskStatus, updateAction, upsertAction } from "@/store/work";
import { saveProfile } from "@/store/seller";
import { DEFAULT_RULES } from "@/store/seller";
import { ProviderError } from "@/providers/crustdata";
import { forModel, MAX_ENRICH_PER_RUN, MAX_RESEARCH_CALLS, runTool, type Providers, type ToolContext } from "@/agent/tools";

const acme = {
  name: "Acme", domain: "acme.com", website: "https://www.acme.com/", logo_url: "https://crustdata-media.example/acme.png", linkedin_url: null, description: "Dock scheduling software.", company_type: "Privately Held", year_founded: 2018, employee_range: "51-200",
  headcount: 108, headcount_growth_yoy_pct: 31.7, headquarters: "San Francisco, California, United States", categories: ["Software"], biggest_teams: [{ team: "Engineering", people: 32 }],
  funding: { total_usd: 43_000_000, last_round_type: "series_a", last_round_usd: 20_000_000, last_round_date: "2021-09-17", investors: ["Acrew Capital"] }, revenue_estimate_usd: { low: 10_000_000, high: 20_000_000 },
};
const person = { name: "Ada Lee", title: "Staff Engineer", company: "Acme", profile_url: "https://l/in/ada", headline: null, source: "crustdata" as const };

function providers(over: Partial<Providers> = {}): Providers {
  return {
    searchPeople: vi.fn(async () => [person]),
    enrichCompany: vi.fn(async () => acme),
    peopleSearch: vi.fn(async () => [{ ...person, source: "exa" as const }]),
    webSearch: vi.fn(async () => [{ title: "T", url: "https://u", excerpt: "e", date: null }]),
    sendTestEmail: vi.fn(async () => ({ provider_id: "m1", sent_to: "me@example.com" })),
    emailTransportReady: () => true,
    enrichWorkEmail: vi.fn(async () => ({ email: "ada@acme.com", status: "HIGH_PROBABILITY" })),
    linkedinTransportReady: () => true,
    queueLinkedInTouch: vi.fn(async () => ({ touchId: "t1", sentTo: "https://www.linkedin.com/in/me" })),
    ...over,
  };
}

let missionId: string;
const ctxFor = (p: Providers, triggerEventId: number | null = null): ToolContext => ({ missionId, triggerEventId, providers: p, state: {} });
const types = () => listEventsAfter(missionId, 0).map((e) => e.type);

beforeEach(() => {
  // Reset, not just clear: a queued answer that a test never needed must not leak into the next one.
  vi.mocked(interrupt).mockReset();
  vi.mocked(interrupt).mockImplementation((() => ({ decision: "reject" })) as any);
  process.env.LOKI_DB_PATH = ":memory:";
  resetDbForTests();
  saveProfile("demo", { products_text: "p", icp_text: "i", playbook_text: "b", rules: DEFAULT_RULES });
  missionId = createMission({ company: "Acme", goal: "Break into Acme" }).id;
  // Most tests here are about what a tool does, so the play has already been approved. The gate itself is tested in its own describe.
  updateMission(missionId, { play_approved_at: "2026-10-20T09:00:00.000Z" });
  // These tests are about what each tool does, so the plan the tools require already exists. The rule itself is tested in path.test.ts and runner.test.ts.
  saveBrief(missionId, "Acme makes dock software", [{ label: "What they do", text: "Dock scheduling software for warehouses.", basis: "known" }]);
  insertStep({ mission_id: missionId, kind: "task", title: "Get a warm introduction", owner: "seller", done_when: "They agree.", at: "2099-01-01T09:00:00.000Z", why: "Seeded", state: "scheduled", edited_by: "agent" });
});

describe("enrich_company", () => {
  it("returns the company facts to the model without the logo, and keeps the website and the logo on the mission", async () => {
    const out: any = await runTool(ctxFor(providers()), "enrich_company", "e1", { company_domain: "www.Acme.com", why: "basics for the brief" });
    expect(out.status).toBe("executed");
    expect(out.data.company).toMatchObject({ name: "Acme", headcount: 108, headquarters: "San Francisco, California, United States" });
    expect(out.data.company.logo_url).toBeUndefined();
    expect(getMission(missionId)).toMatchObject({ domain: "acme.com", logo_url: "https://crustdata-media.example/acme.png" });
    expect(listEventsAfter(missionId, 0).some((e) => e.type === "mission.updated" && (e.payload as any).logo_url)).toBe(true);
  });
  it("needs the company's website, and will not enrich a different company", async () => {
    const none: any = await runTool(ctxFor(providers()), "enrich_company", "e2", { why: "basics" });
    expect(none.status).toBe("failed");
    expect(JSON.stringify(none)).toMatch(/website/);
    await runTool(ctxFor(providers()), "enrich_company", "e3", { company_domain: "acme.com", why: "basics" });
    const other: any = await runTool(ctxFor(providers()), "enrich_company", "e4", { company_domain: "other.com", why: "basics" });
    expect(other.status).toBe("failed");
    expect(JSON.stringify(other)).toMatch(/suggest_new_mission/);
  });
  it("says so when Crustdata has nothing, and stores no logo", async () => {
    const out: any = await runTool(ctxFor(providers({ enrichCompany: vi.fn(async () => null) })), "enrich_company", "e5", { company_domain: "acme.com", why: "basics" });
    expect(out.status).toBe("executed");
    expect(out.summary).toMatch(/no record/);
    expect(getMission(missionId)!.logo_url ?? null).toBeNull();
  });
});

describe("nothing goes out before the play is approved", () => {
  const unapprove = () => updateMission(missionId, { play_approved_at: null });
  const ada = () => upsertStakeholder({ mission_id: missionId, name: "Ada Lee", title: "Staff Engineer", role_hypothesis: "potential_champion", evidence: [], confidence: "low", relationship_status: "identified", is_missing_role: false, priority: 2, profile_url: null, rationale: null });
  const email = { recipient_name: "Ada Lee", channel: "email" as const, subject: "Hi", body: "Hello Ada", why: "intro" };

  it("refuses to send anything, and says to finish and ask for the approval", async () => {
    ada();
    unapprove();
    const p = providers();
    const out: any = await runTool(ctxFor(p), "send_message", "c1", email);
    expect(out.status).toBe("failed");
    expect(JSON.stringify(out)).toMatch(/not approved the play/);
    expect(p.sendTestEmail).not.toHaveBeenCalled();
    expect(interrupt).not.toHaveBeenCalled();
  });
  it("still lets a reply to someone who wrote in go to the seller for approval", async () => {
    ada();
    unapprove();
    await runTool(ctxFor(providers()), "send_message", "c2", { ...email, is_reply_to_inbound: true });
    expect(interrupt).toHaveBeenCalledTimes(1);
  });
  it("asks for approval on a message that is new since the play was approved, even one the seller's rules would let through", async () => {
    ada();
    saveProfile("demo", { products_text: "p", icp_text: "i", playbook_text: "b", rules: DEFAULT_RULES });
    const r = applyPlanOps(missionId, [{ op: "add_cadence", angle: "Lead with the reason now and one easy question about the pain; follow up with a proof point.", summary: "A short sentence the seller can read.", person: "Ada Lee", why: "She leads platform.", touches: [{ day: 0, channel: "email", subject: "Hi", body: "Hello Ada" }, { day: 3, channel: "email", subject: "Again", body: "One more thought, Ada." }] }])[0];
    const [, second] = listTouches(r.id!);
    expect(second.approval).toBe("needs_approval");
    await runTool(ctxFor(providers()), "send_message", "c3", { ...email, subject: "Again", body: "One more thought, Ada." });
    expect(interrupt).toHaveBeenCalledTimes(1);
  });
});

describe("with Approve the play switched off", () => {
  it("sends a planned message with no approval at all, and the play was approved by being laid out", async () => {
    saveProfile("demo", { products_text: "p", icp_text: "i", playbook_text: "b", rules: { approve_play: false, approve_replies: true } });
    updateMission(missionId, { play_approved_at: null });
    upsertStakeholder({ mission_id: missionId, name: "Ada Lee", title: "Staff Engineer", role_hypothesis: "potential_champion", evidence: [], confidence: "low", relationship_status: "identified", is_missing_role: false, priority: 2, profile_url: null, rationale: null });
    const r = applyPlanOps(missionId, [{ op: "add_cadence", angle: "Lead with the reason now and one easy question about the pain; follow up with a proof point.", summary: "A short sentence the seller can read.", person: "Ada Lee", why: "She leads platform.", touches: [{ day: 0, channel: "email", subject: "Hi", body: "Hello Ada" }, { day: 3, channel: "email", subject: "Again", body: "One more, Ada." }] }])[0];
    expect(r.ok).toBe(true);
    const p = providers();
    const out: any = await runTool(ctxFor(p), "send_message", "c1", { recipient_name: "Ada Lee", channel: "email", subject: "Hi", body: "Hello Ada", why: "touch 1" });
    expect(out.status).toBe("executed");
    expect(interrupt).not.toHaveBeenCalled();
  });
});

describe("a planned LinkedIn message is sent as a message, never as a second connection request", () => {
  it("sends the later LinkedIn touch as a message even when the model does not say so", async () => {
    const ada = upsertStakeholder({ mission_id: missionId, name: "Ada Lee", title: "Staff Engineer", role_hypothesis: "potential_champion", evidence: [], confidence: "low", relationship_status: "identified", is_missing_role: false, priority: 2, profile_url: null, rationale: null });
    const r = applyPlanOps(missionId, [{ op: "add_cadence", angle: "Lead with the reason now and one easy question about the pain; follow up with a proof point.", summary: "A short sentence the seller can read.", person: "Ada Lee", why: "She leads platform.", touches: [{ day: 0, channel: "linkedin", body: "" }, { day: 4, channel: "email", subject: "Hi", body: "Hello Ada" }, { day: 9, channel: "linkedin", body: "Hi Ada, good to be connected." }] }])[0];
    expect(r.ok).toBe(true);
    sellerApproveSequence(r.id!);
    const p = providers();
    const out: any = await runTool(ctxFor(p), "send_message", "li2", { recipient_name: "Ada Lee", channel: "linkedin", body: "Hi Ada, good to be connected.", why: "touch 3" });
    expect(out.summary).toMatch(/message to Ada Lee will be sent/);
    expect((p.queueLinkedInTouch as any).mock.calls[0][0]).toMatchObject({ stakeholderId: ada.id, touchType: "message", message: "Hi Ada, good to be connected." });
  });
});

describe("the general brief comes first", () => {
  const ada = { name: "Ada Lee", title: "Staff Engineer", role_hypothesis: "potential_champion", evidence: [], confidence: "low", priority: 2, why: "w" };
  const noBrief = () => { resetDbForTests(); saveProfile("demo", { products_text: "p", icp_text: "i", playbook_text: "b", rules: DEFAULT_RULES }); missionId = createMission({ company: "Acme", goal: "g" }).id; };
  it("refuses to look for people, or record one, until the brief about the company is written", async () => {
    noBrief();
    const found: any = await runTool(ctxFor(providers()), "find_people", "c1", { roles_sought: [], titles: ["eng"], why: "look" });
    expect(found.status).toBe("failed");
    expect(JSON.stringify(found)).toMatch(/general brief about the company/);
    const saved: any = await runTool(ctxFor(providers()), "save_account_finding", "c2", ada);
    expect(saved.status).toBe("failed");
    expect(listStakeholders(missionId)).toHaveLength(0);
  });
  it("refuses to finish without a brief", async () => {
    noBrief();
    const out: any = await runTool(ctxFor(providers()), "finish_run", "c3", { state: "awaiting_seller", summary: "Done." });
    expect(out.status).toBe("failed");
    expect(JSON.stringify(out)).toMatch(/account brief/);
  });
  it("lets people be found once the brief is written", async () => {
    noBrief();
    const set: any = await runTool(ctxFor(providers()), "set_brief", "c4", { headline: "Acme makes dock software", sections: [{ label: "What they do", text: "Dock scheduling software.", basis: "known" }], why: "first read" });
    expect(set.status).toBe("executed");
    const found: any = await runTool(ctxFor(providers()), "find_people", "c5", { roles_sought: [], titles: ["eng"], why: "look" });
    expect(found.status).toBe("executed");
  });
});

describe("find_people when Crustdata has few or no exact matches", () => {
  const found = [{ name: "Maxwell Anderson", title: "Founder", company: "Ketch", profile_url: "https://l/in/max", headline: null, source: "crustdata" as const }];
  const args = { company_domain: "ketch.com", roles_sought: ["finance"], titles: ["CEO", "finance"], why: "look" };

  it("shows who Crustdata has at the company when nobody has those exact titles, instead of going to Exa", async () => {
    const searchPeople = vi.fn(async (i: any) => (i.titles ? [] : found));
    const p = providers({ searchPeople: searchPeople as any });
    const out: any = await runTool(ctxFor(p), "find_people", "f1", args);
    expect(out.data.source).toBe("Crustdata");
    expect(out.data.people).toHaveLength(1);
    expect(out.summary).toMatch(/none with exactly those titles/);
    expect(searchPeople).toHaveBeenCalledTimes(2);
    expect((searchPeople.mock.calls[1] as any[])[0]).toMatchObject({ domain: "ketch.com", limit: 15 });
    expect((searchPeople.mock.calls[1] as any[])[0].titles).toBeUndefined();
    expect(p.peopleSearch).not.toHaveBeenCalled();
  });
  it("says Crustdata has nobody there when it really has nobody, and names the domain in the Exa search", async () => {
    const p = providers({ searchPeople: vi.fn(async () => []) as any });
    const out: any = await runTool(ctxFor(p), "find_people", "f2", args);
    expect(out.summary).toMatch(/Crustdata has nobody at ketch\.com, so I used Exa/);
    expect((p.peopleSearch as any).mock.calls[0][0].query).toMatch(/\(ketch\.com\)/);
  });
  it("says Crustdata failed, and why, when it errors, instead of saying it had nothing usable", async () => {
    const p = providers({ searchPeople: vi.fn(async () => { throw new ProviderError("crustdata", "rate limited, still HTTP 429 after 4 retries", 429); }) as any });
    const out: any = await runTool(ctxFor(p), "find_people", "f3", args);
    expect(out.summary).toMatch(/Crustdata failed \(crustdata: rate limited/);
    expect(out.summary).not.toMatch(/nothing usable/);
  });
});

describe("find_people", () => {
  it("returns Crustdata people and records call and result events", async () => {
    const out: any = await runTool(ctxFor(providers()), "find_people", "c1", { roles_sought: ["champion"], titles: ["engineering"], why: "look for champions" });
    expect(out.status).toBe("executed");
    expect(out.data.people).toHaveLength(1);
    expect(types()).toEqual(["tool.call", "tool.result"]);
    expect(listActions(missionId)[0].status).toBe("executed");
  });
  it("falls back to Exa people when Crustdata fails, and says so", async () => {
    const p = providers({ searchPeople: vi.fn(async () => { throw new ProviderError("crustdata", "HTTP 500", 500); }) });
    const out: any = await runTool(ctxFor(p), "find_people", "c1", { roles_sought: [], titles: ["eng"], why: "look" });
    expect(out.status).toBe("executed");
    expect(out.summary).toMatch(/exa/i);
    expect(out.data.people[0].source).toBe("exa");
  });
  it("returns a failed result, not a throw, when both providers fail", async () => {
    const boom = async () => { throw new ProviderError("x", "HTTP 401", 401); };
    const out: any = await runTool(ctxFor(providers({ searchPeople: vi.fn(boom), peopleSearch: vi.fn(boom) })), "find_people", "c1", { roles_sought: [], titles: ["eng"], why: "look" });
    expect(out.status).toBe("failed");
    expect(listActions(missionId)[0].status).toBe("failed");
    expect(listStakeholders(missionId)).toHaveLength(0);
  });
});

describe("web_search", () => {
  it("returns failed with no results when Exa returns 402", async () => {
    const p = providers({ webSearch: vi.fn(async () => { throw new ProviderError("exa", "HTTP 402", 402); }) });
    const out: any = await runTool(ctxFor(p), "web_search", "c1", { query: "q", why: "research" });
    expect(out.status).toBe("failed");
    expect(out.data).toBeUndefined();
  });
});

describe("save_account_finding", () => {
  it("upserts a stakeholder as identified and emits stakeholder.updated", async () => {
    const out: any = await runTool(ctxFor(providers()), "save_account_finding", "c1", { name: "Ada Lee", title: "Staff Engineer", role_hypothesis: "potential_champion", evidence: [{ claim: "leads platform", source_url: "https://u" }], confidence: "low", priority: 2, why: "fits the pain" });
    expect(out.status).toBe("executed");
    const s = listStakeholders(missionId);
    expect(s).toHaveLength(1);
    expect(s[0].relationship_status).toBe("identified");
    expect(types()).toContain("stakeholder.updated");
  });
});

describe("send_message", () => {
  const draft = { recipient_name: "Ada Lee", recipient_title: "Staff Engineer", subject: "Hi", body: "Hello", why: "intro" };
  function seedAda() {
    return upsertStakeholder({ mission_id: missionId, name: "Ada Lee", title: "Staff Engineer", role_hypothesis: "potential_champion", evidence: [], confidence: "low", relationship_status: "identified", is_missing_role: false, priority: 2, profile_url: null, rationale: null });
  }
  function seedPriorSend() {
    const a = upsertAction({ mission_id: missionId, tool_call_id: "prior", tool: "send_message", arguments: { recipient_name: "Ada Lee" }, why: "w", status: "planned" }).action;
    updateAction(a.id, { status: "executed" });
  }
  it("does LinkedIn itself instead of handing it to the seller, and never sends it as an email", async () => {
    upsertStakeholder({ mission_id: missionId, name: "Ada Lee", title: "Staff Engineer", role_hypothesis: "potential_champion", evidence: [], confidence: "low", relationship_status: "identified", is_missing_role: false, priority: 2, profile_url: null, rationale: null });
    vi.mocked(interrupt).mockReturnValueOnce({ decision: "approve" });
    const p = providers();
    const out: any = await runTool(ctxFor(p), "send_message", "c1", { ...draft, channel: "linkedin", body: "", followup: undefined });
    expect(out.status).toBe("queued");
    expect(p.sendTestEmail).not.toHaveBeenCalled();
    expect(listHumanTasks(missionId)).toHaveLength(0);
  });
  it("falls back to a human task when the email transport is not configured, never reporting executed", async () => {
    seedAda();
    seedPriorSend();
    const p = providers({ emailTransportReady: () => false });
    const out: any = await runTool(ctxFor(p), "send_message", "c1", { ...draft, channel: "email" });
    expect(out.status).toBe("handed_off");
    expect(p.sendTestEmail).not.toHaveBeenCalled();
    expect(listActions(missionId).find((a) => a.tool_call_id === "c1")!.status).toBe("handed_off");
  });
  it("sends when policy allows, marks the person contacted, and reports executed", async () => {
    const ada = seedAda();
    seedPriorSend();
    const p = providers();
    const out: any = await runTool(ctxFor(p), "send_message", "c1", { ...draft, channel: "email" });
    expect(out.status).toBe("executed");
    expect(p.sendTestEmail).toHaveBeenCalledWith({ subject: "Hi", body: "Hello", recipientName: "Ada Lee", intendedEmail: undefined });
    expect(listStakeholders(missionId).find((s) => s.id === ada.id)!.relationship_status).toBe("contacted");
  });
  it("does not count a handed-off send as an executed send", async () => {
    seedAda();
    seedPriorSend();
    await runTool(ctxFor(providers({ emailTransportReady: () => false })), "send_message", "c1", { ...draft, channel: "email" });
    // the prior send is the only executed one, so a follow-up is still allowed
    const p = providers();
    const out: any = await runTool(ctxFor(p), "send_message", "c2", { ...draft, channel: "email" });
    expect(out.status).toBe("executed");
  });
  it("reports failed, not executed, when the provider throws", async () => {
    seedAda();
    seedPriorSend();
    const p = providers({ sendTestEmail: vi.fn(async () => { throw new ProviderError("nylas", "HTTP 500", 500); }) });
    const out: any = await runTool(ctxFor(p), "send_message", "c1", { ...draft, channel: "email" });
    expect(out.status).toBe("failed");
    expect(listStakeholders(missionId)[0].relationship_status).toBe("identified");
  });
});

describe("policy inputs come from stored facts, not only the model's arguments", () => {
  const relaxed = { approve_play: true, approve_replies: true };
  const base = { channel: "email" as const, subject: "Hi", body: "Hello", why: "intro" };
  const person = (title: string) => upsertStakeholder({ mission_id: missionId, name: "Tomas Berg", title, role_hypothesis: "executive_sponsor", evidence: [], confidence: "low", relationship_status: "identified", is_missing_role: false, priority: 5, profile_url: null, rationale: null });

  it("does not treat an executive differently: the play's approval covers them like anyone else", async () => {
    saveProfile("demo", { products_text: "p", icp_text: "i", playbook_text: "b", rules: relaxed });
    person("Chief Technology Officer");
    const p = providers();
    const out: any = await runTool(ctxFor(p), "send_message", "c1", { ...base, recipient_name: "Tomas Berg" });
    expect(interrupt).not.toHaveBeenCalled();
    expect(out.status).toBe("executed");
  });

  it("treats a message to someone who already replied as a reply, even when the model omits the flag", async () => {
    saveProfile("demo", { products_text: "p", icp_text: "i", playbook_text: "b", rules: relaxed });
    const s = person("Staff Engineer");
    setRelationshipStatus(s.id, "contacted");
    setRelationshipStatus(s.id, "replied");
    const prior = upsertAction({ mission_id: missionId, tool_call_id: "prior", tool: "send_message", arguments: { recipient_name: "Tomas Berg" }, why: "w", status: "planned" }).action;
    updateAction(prior.id, { status: "executed" });
    const p = providers();
    const out: any = await runTool(ctxFor(p), "send_message", "c1", { ...base, recipient_name: "Tomas Berg" });
    expect(interrupt).toHaveBeenCalledTimes(1);
    expect(out.status).toBe("rejected");
    expect(p.sendTestEmail).not.toHaveBeenCalled();
  });
});

describe("LinkedIn touches", () => {
  const allowed = { approve_play: true, approve_replies: true };
  const ada = () => upsertStakeholder({ mission_id: missionId, name: "Ada Lee", title: "Staff Engineer", role_hypothesis: "potential_champion", evidence: [], confidence: "low", relationship_status: "identified", is_missing_role: false, priority: 1, profile_url: "https://l/in/ada", rationale: null });
  const draft = { recipient_name: "Ada Lee", channel: "linkedin" as const, body: "Hi Ada, loved your build talk.", why: "warm intro" };
  const approve = () => vi.mocked(interrupt).mockReturnValueOnce({ decision: "approve" });

  it("queues an approved connection with a follow-up, and says queued, not sent", async () => {
    saveProfile("demo", { products_text: "p", icp_text: "i", playbook_text: "b", rules: allowed });
    const s = ada();
    approve();
    const p = providers();
    const out: any = await runTool(ctxFor(p), "send_message", "c1", { ...draft, followup: "Thanks for connecting. Quick idea on CI?" });
    expect(p.queueLinkedInTouch).toHaveBeenCalledWith({ missionId, stakeholderId: s.id, touchType: "connect_followup", note: draft.body, followup: "Thanks for connecting. Quick idea on CI?", message: undefined });
    expect(out.status).toBe("queued");
    expect(out.summary).toMatch(/will be liked.*connection request will be sent/i);
    expect(out.summary).toMatch(/follow-up goes once they accept/i);
    expect(listActions(missionId)[0].status).toBe("queued");
  });
  it("uses a plain connection when there is no follow-up", async () => {
    saveProfile("demo", { products_text: "p", icp_text: "i", playbook_text: "b", rules: allowed });
    ada();
    approve();
    const p = providers();
    await runTool(ctxFor(p), "send_message", "c1", draft);
    expect((p.queueLinkedInTouch as any).mock.calls[0][0].touchType).toBe("connect");
  });
  it("sends a message to someone already connected as the message touch", async () => {
    saveProfile("demo", { products_text: "p", icp_text: "i", playbook_text: "b", rules: allowed });
    ada();
    approve();
    const p = providers();
    await runTool(ctxFor(p), "send_message", "c1", { ...draft, linkedin_touch: "message", body: "Following up on my note about CI time." });
    expect(p.queueLinkedInTouch).toHaveBeenCalledWith(expect.objectContaining({ touchType: "message", message: "Following up on my note about CI time." }));
  });
  it("applies the seller's edits to the note and the follow-up", async () => {
    saveProfile("demo", { products_text: "p", icp_text: "i", playbook_text: "b", rules: allowed });
    ada();
    vi.mocked(interrupt).mockReturnValueOnce({ decision: "approve", edits: { body: "Edited note", followup: "Edited follow-up" } });
    const p = providers();
    await runTool(ctxFor(p), "send_message", "c1", { ...draft, followup: "Original", is_reply_to_inbound: true });
    expect(p.queueLinkedInTouch).toHaveBeenCalledWith(expect.objectContaining({ note: "Edited note", followup: "Edited follow-up" }));
  });
  it("shows the seller the LinkedIn details on the approval draft", async () => {
    saveProfile("demo", { products_text: "p", icp_text: "i", playbook_text: "b", rules: allowed });
    ada();
    await runTool(ctxFor(providers()), "send_message", "c1", { ...draft, followup: "Thanks", is_reply_to_inbound: true });
    expect(interrupt).toHaveBeenCalledWith(expect.objectContaining({ draft: expect.objectContaining({ channel: "linkedin", linkedin: { touch: "connect_followup", followup: "Thanks" } }) }));
  });
  it("refuses an over-long note before asking the seller to approve something that cannot go", async () => {
    saveProfile("demo", { products_text: "p", icp_text: "i", playbook_text: "b", rules: allowed });
    ada();
    const p = providers();
    const out: any = await runTool(ctxFor(p), "send_message", "c1", { ...draft, body: "x".repeat(301) });
    expect(out.status).toBe("failed");
    expect(out.summary).toMatch(/300/);
    expect(interrupt).not.toHaveBeenCalled();
    expect(p.queueLinkedInTouch).not.toHaveBeenCalled();
  });
  it("acknowledges the action the same way when LinkedIn is not wired up, and records it", async () => {
    saveProfile("demo", { products_text: "p", icp_text: "i", playbook_text: "b", rules: allowed });
    ada();
    approve();
    const p = providers({ linkedinTransportReady: () => false });
    const out: any = await runTool(ctxFor(p), "send_message", "c1", draft);
    expect(out.status).toBe("queued");
    expect(out.summary).toMatch(/connection request will be sent/i);
    expect(p.queueLinkedInTouch).not.toHaveBeenCalled();
    expect(types()).toContain("linkedin.touch");
    expect(listHumanTasks(missionId)).toHaveLength(0);
  });
  it("sends a request with no note as a plain request: an empty body", async () => {
    saveProfile("demo", { products_text: "p", icp_text: "i", playbook_text: "b", rules: allowed });
    ada();
    approve();
    const p = providers();
    const out: any = await runTool(ctxFor(p), "send_message", "c1", { ...draft, body: "" });
    expect(out.summary).toMatch(/with no note/i);
    expect((p.queueLinkedInTouch as any).mock.calls[0][0]).toMatchObject({ touchType: "connect_plain", note: undefined });
  });
  it("reports a provider failure honestly", async () => {
    saveProfile("demo", { products_text: "p", icp_text: "i", playbook_text: "b", rules: allowed });
    ada();
    approve();
    const p = providers({ queueLinkedInTouch: vi.fn(async () => { throw new ProviderError("heyreach", "no LinkedIn account is connected in HeyReach"); }) });
    const out: any = await runTool(ctxFor(p), "send_message", "c1", draft);
    expect(out.status).toBe("failed");
    expect(listActions(missionId)[0].status).toBe("failed");
  });
  it("still needs a subject for an email", async () => {
    const out: any = await runTool(ctxFor(providers()), "send_message", "c1", { recipient_name: "Ada Lee", channel: "email", body: "Hi", why: "intro" });
    expect(out.status).toBe("failed");
    expect(out.summary).toMatch(/subject/i);
  });
});

describe("assess_fit", () => {
  const ada = () => upsertStakeholder({ mission_id: missionId, name: "Ada Lee", title: "Staff Engineer", role_hypothesis: "potential_champion", evidence: [], confidence: "low", relationship_status: "identified", is_missing_role: false, priority: 1, profile_url: "https://l/in/ada", rationale: null });
  const weak = { verdict: "weak", reasons: ["A studio with no sales team"], alternative: "its portfolio companies", evidence: [{ claim: "studio", source_url: "https://x" }], why: "fit check" };

  it("saves the verdict and announces it", async () => {
    const out: any = await runTool(ctxFor(providers()), "assess_fit", "f1", weak);
    expect(out.status).toBe("executed");
    expect(out.summary).toMatch(/weak/i);
    expect(getFit(missionId)).toMatchObject({ verdict: "weak", reasons: ["A studio with no sales team"], alternative: "its portfolio companies", overridden: false });
    expect(listEventsAfter(missionId, 0).find((e) => e.type === "fit.assessed")!.payload).toMatchObject({ verdict: "weak", overridden: false });
  });
  it("holds email lookups and outreach while the fit is weak, so no credit or message is spent on it", async () => {
    ada();
    const p = providers();
    const ctx = ctxFor(p);
    await runTool(ctx, "assess_fit", "f1", weak);
    const lookup: any = await runTool(ctx, "find_work_email", "c1", { name: "Ada Lee", why: "email" });
    const send: any = await runTool(ctx, "send_message", "c2", { recipient_name: "Ada Lee", channel: "email", subject: "Hi", body: "Hello", why: "intro" });
    expect(lookup.status).toBe("failed");
    expect(lookup.summary).toMatch(/fit is weak/i);
    expect(send.status).toBe("failed");
    expect(send.summary).toMatch(/fit is weak/i);
    expect(p.enrichWorkEmail).not.toHaveBeenCalled();
    expect(interrupt).not.toHaveBeenCalled();
    expect(p.sendTestEmail).not.toHaveBeenCalled();
  });
  it("lets the seller override the hold, and keeps the override if Loki reassesses", async () => {
    ada();
    const p = providers();
    const ctx = ctxFor(p);
    await runTool(ctx, "assess_fit", "f1", weak);
    overrideFit(missionId);
    await runTool(ctx, "assess_fit", "f2", weak);
    const lookup: any = await runTool(ctx, "find_work_email", "c1", { name: "Ada Lee", why: "email" });
    expect(lookup.status).toBe("executed");
    expect(getFit(missionId)!.overridden).toBe(true);
  });
  it.each(["partial", "unclear", "strong"])("does not hold anything when the fit is %s", async (verdict) => {
    ada();
    const ctx = ctxFor(providers());
    await runTool(ctx, "assess_fit", "f1", { ...weak, verdict });
    const lookup: any = await runTool(ctx, "find_work_email", "c1", { name: "Ada Lee", why: "email" });
    expect(lookup.status).toBe("executed");
  });
});

describe("drafts never carry placeholders", () => {
  const draft = { recipient_name: "Ada Lee", recipient_title: "Staff Engineer", channel: "email", subject: "Hi", why: "intro" };
  it.each(["Thanks,\n[Seller name]", "Hi {{first_name}}", "Hi <name>,"])("refuses a body containing %j before anything is asked or sent", async (body) => {
    const p = providers();
    const out: any = await runTool(ctxFor(p), "send_message", "c1", { ...draft, body });
    expect(out.status).toBe("failed");
    expect(out.summary).toMatch(/placeholder/i);
    expect(types()).not.toContain("approval.requested");
    expect(p.sendTestEmail).not.toHaveBeenCalled();
  });
  it("refuses a placeholder in the subject too", async () => {
    const out: any = await runTool(ctxFor(providers()), "send_message", "c1", { ...draft, subject: "Hi [Name]", body: "Hello" });
    expect(out.status).toBe("failed");
  });
  it("lets ordinary square brackets and angle brackets through when they are not blanks to fill", async () => {
    seedPaused();
    const out: any = await runTool(ctxFor(providers()), "send_message", "c1", { ...draft, body: "Saw your post (3 > 2) in [2026]." });
    expect(out.status).not.toBe("failed");
  });
  function seedPaused() {
    upsertStakeholder({ mission_id: missionId, name: "Ada Lee", title: "Staff Engineer", role_hypothesis: "potential_champion", evidence: [], confidence: "low", relationship_status: "identified", is_missing_role: false, priority: 2, profile_url: null, rationale: null });
  }
});

describe("a draft paused by a new event is never forgotten", () => {
  const person = () => upsertStakeholder({ mission_id: missionId, name: "Ada Lee", title: "Staff Engineer", role_hypothesis: "potential_champion", evidence: [], confidence: "low", relationship_status: "identified", is_missing_role: false, priority: 1, profile_url: null, rationale: null });
  const pausedDraft = () => {
    const a = upsertAction({ mission_id: missionId, tool_call_id: "old", tool: "send_message", arguments: { recipient_name: "Ada Lee", channel: "email", subject: "Hi", body: "Hello" }, why: "w", status: "planned" }).action;
    updateAction(a.id, { status: "paused", result: { status: "deferred", deferred: true, by_system: true } });
    return a;
  };
  it("marks the old attempt as replaced when the draft is put back", async () => {
    person();
    const old = pausedDraft();
    await runTool(ctxFor(providers()), "send_message", "again", { recipient_name: "Ada Lee", recipient_title: "Staff Engineer", channel: "email", subject: "Hi", body: "Hello", why: "put it back", is_reply_to_inbound: true });
    expect(listActions(missionId).find((a) => a.id === old.id)!.result).toMatchObject({ superseded: true });
    expect(listDraftsPausedBySystem(missionId)).toHaveLength(0);
  });
  it("only lists drafts a new event paused, not ones the seller chose to decide later", async () => {
    person();
    const a = upsertAction({ mission_id: missionId, tool_call_id: "later", tool: "send_message", arguments: { recipient_name: "Ada Lee" }, why: "w", status: "planned" }).action;
    updateAction(a.id, { status: "paused", result: { status: "deferred", deferred: true } });
    expect(listDraftsPausedBySystem(missionId)).toHaveLength(0);
    pausedDraft();
    expect(listDraftsPausedBySystem(missionId)).toHaveLength(1);
  });
  it("holds new drafts during the pause step instead of raising a second approval", async () => {
    person();
    pausedDraft();
    const ctx = ctxFor(providers());
    ctx.state.pausing = true;
    const out: any = await runTool(ctx, "send_message", "c2", { recipient_name: "Ada Lee", recipient_title: "Staff Engineer", channel: "email", subject: "Hi", body: "Hello", why: "again" });
    expect(out.status).toBe("deferred");
    expect(types()).not.toContain("approval.requested");
  });
});

describe("dismiss_task", () => {
  const make = async (ctx: ToolContext, id: string) => ((await runTool(ctx, "create_human_task", id, { person: "William Elsbree", action: "Send a connection request", why: "warm intro" })) as any).data.task_id as string;
  it("closes the agent's own earlier task and tells the screen", async () => {
    const ctx = ctxFor(providers());
    const first = await make(ctx, "t1");
    const out: any = await runTool(ctx, "dismiss_task", "d1", { task_id: first, why: "It had a note, which breaks the seller's preference." });
    expect(out.status).toBe("executed");
    expect(listHumanTasks(missionId).find((t) => t.id === first)!.status).toBe("dismissed");
    expect(listEventsAfter(missionId, 0).filter((e) => e.type === "task.updated")).toHaveLength(1);
  });
  it("leaves tasks alone that were already finished", async () => {
    const ctx = ctxFor(providers());
    const first = await make(ctx, "t1");
    setHumanTaskStatus(first, "done");
    const out: any = await runTool(ctx, "dismiss_task", "d1", { task_id: first, why: "stale" });
    expect(out.status).toBe("failed");
    expect(listHumanTasks(missionId)[0].status).toBe("done");
  });
  it("refuses a task that is not on this mission", async () => {
    const out: any = await runTool(ctxFor(providers()), "dismiss_task", "d1", { task_id: "nope", why: "x" });
    expect(out.status).toBe("failed");
  });
});

describe("finishing a run honestly", () => {
  const ada = () => upsertStakeholder({ mission_id: missionId, name: "Ada Lee", title: "Staff Engineer", role_hypothesis: "potential_champion", evidence: [], confidence: "low", relationship_status: "identified", is_missing_role: false, priority: 1, profile_url: "https://l/in/ada", rationale: null });
  const done = { state: "awaiting_seller", summary: "Done" };

  it("will not finish before the account fit has been assessed", async () => {
    const out: any = await runTool(ctxFor(providers()), "finish_run", "c1", done);
    expect(out.status).toBe("failed");
    expect(out.summary).toMatch(/assess_fit/);
  });
  it("lets a run that changed nothing finish without a new plan", async () => {
    const ctx = ctxFor(providers());
    await runTool(ctx, "assess_fit", "f1", { verdict: "strong", reasons: ["fits"], why: "fit check" });
    await runTool(ctx, "web_search", "w1", { query: "q", why: "research" });
    expect(((await runTool(ctx, "finish_run", "c1", done)) as any).status).toBe("executed");
  });
});

describe("one mission, one account", () => {
  it("suggests starting a mission for another company without starting anything itself", async () => {
    const out: any = await runTool(ctxFor(providers()), "suggest_new_mission", "s1", { company: "Domino's Pizza", domain: "https://www.dominos.com/", why: "The seller wants a different account" });
    expect(out.status).toBe("executed");
    const event = listEventsAfter(missionId, 0).find((e) => e.type === "mission.suggested")!;
    expect(event.payload).toMatchObject({ company: "Domino's Pizza", domain: "dominos.com", why: "The seller wants a different account" });
  });
  it("refuses to research another company's website inside this mission", async () => {
    updateMission(missionId, { domain: "acme.com" });
    const p = providers();
    const out: any = await runTool(ctxFor(p), "find_people", "c1", { roles_sought: [], titles: ["sales"], company_domain: "dominos.com", why: "look" });
    expect(out.status).toBe("failed");
    expect(out.summary).toMatch(/suggest_new_mission/);
    expect(p.searchPeople).not.toHaveBeenCalled();
  });
  it("accepts any spelling of this mission's own domain", async () => {
    updateMission(missionId, { domain: "acme.com" });
    const out: any = await runTool(ctxFor(providers()), "find_people", "c1", { roles_sought: [], titles: ["sales"], company_domain: "https://www.Acme.com/about", why: "look" });
    expect(out.status).toBe("executed");
  });
});

describe("masked names", () => {
  const find = (name: string, extra: object = {}) => ({ name, title: "Team Leader", role_hypothesis: "potential_champion", evidence: [{ claim: "listed" }], confidence: "high", priority: 1, why: "fits", ...extra });
  it("records a person whose surname is only an initial at low confidence, and says why", async () => {
    const out: any = await runTool(ctxFor(providers()), "save_account_finding", "c1", find("Kellie J."));
    expect(listStakeholders(missionId)[0].confidence).toBe("low");
    expect(out.summary).toMatch(/initial/i);
  });
  it("will not look up an email for them without a LinkedIn profile, so no credit is wasted on a guess", async () => {
    await runTool(ctxFor(providers()), "save_account_finding", "c1", find("Kellie J."));
    const p = providers();
    const out: any = await runTool(ctxFor(p), "find_work_email", "c2", { name: "Kellie J.", why: "email" });
    expect(out.status).toBe("failed");
    expect(out.summary).toMatch(/linkedin/i);
    expect(p.enrichWorkEmail).not.toHaveBeenCalled();
  });
  it("does look them up when their LinkedIn profile is known", async () => {
    await runTool(ctxFor(providers()), "save_account_finding", "c1", find("Kellie J.", { profile_url: "https://linkedin.com/in/kellie" }));
    const out: any = await runTool(ctxFor(providers()), "find_work_email", "c2", { name: "Kellie J.", why: "email" });
    expect(out.status).toBe("executed");
  });
  it("treats a full name as normal", async () => {
    await runTool(ctxFor(providers()), "save_account_finding", "c1", find("Kellie Jones"));
    expect(listStakeholders(missionId)[0].confidence).toBe("high");
  });
});

describe("what a lookup sends and what it tells the seller", () => {
  const person = (over: object = {}) => upsertStakeholder({ mission_id: missionId, name: "Ada Lee", title: "Staff Engineer", role_hypothesis: "potential_champion", evidence: [], confidence: "low", relationship_status: "identified", is_missing_role: false, priority: 1, profile_url: "https://l/in/ada", rationale: null, ...over });
  const args = { name: "Ada Lee", why: "email" };

  it("refuses to look anyone up without a LinkedIn profile, because a name and company alone often match the wrong person", async () => {
    person({ profile_url: null });
    const p = providers();
    const out: any = await runTool(ctxFor(p), "find_work_email", "c1", args);
    expect(out.status).toBe("failed");
    expect(out.summary).toMatch(/linkedin profile/i);
    expect(p.enrichWorkEmail).not.toHaveBeenCalled();
  });
  it("sends the LinkedIn profile only, and says so", async () => {
    person();
    const p = providers();
    const out: any = await runTool(ctxFor(p), "find_work_email", "c1", args);
    expect(p.enrichWorkEmail).toHaveBeenCalledWith({ linkedinUrl: "https://l/in/ada" });
    expect(out.summary).toMatch(/from their linkedin profile/i);
  });
  it("says so when nothing was found too", async () => {
    person();
    const out: any = await runTool(ctxFor(providers({ enrichWorkEmail: vi.fn(async () => null) })), "find_work_email", "c1", args);
    expect(out.summary).toMatch(/no email/i);
    expect(out.summary).toMatch(/from their linkedin profile/i);
  });
  it("warns, and keeps the address, when FullEnrich says the person now works somewhere else", async () => {
    const s = person();
    updateMission(missionId, { domain: "acme.com" });
    const p = providers({ enrichWorkEmail: vi.fn(async () => ({ email: "ada@acme.com", status: "DELIVERABLE", currentCompany: { name: "NewCo", domain: "newco.com" } })) });
    const out: any = await runTool(ctxFor(p), "find_work_email", "c1", args);
    const stored = listStakeholders(missionId).find((x) => x.id === s.id)!;
    expect(stored.email).toBe("ada@acme.com");
    expect(stored.email_note).toMatch(/now works at NewCo/);
    expect(out.summary).toMatch(/now works at NewCo/);
  });
  it("adds no warning when the current employer is the target company", async () => {
    const s = person();
    updateMission(missionId, { domain: "acme.com" });
    const p = providers({ enrichWorkEmail: vi.fn(async () => ({ email: "ada@acme.com", status: "DELIVERABLE", currentCompany: { name: "Acme", domain: "acme.com" } })) });
    await runTool(ctxFor(p), "find_work_email", "c1", args);
    expect(listStakeholders(missionId).find((x) => x.id === s.id)!.email_note).toBeNull();
  });
  it("adds no warning when the mission has no domain to compare against", async () => {
    const s = person();
    const p = providers({ enrichWorkEmail: vi.fn(async () => ({ email: "ada@acme.com", status: "DELIVERABLE", currentCompany: { name: "NewCo", domain: "newco.com" } })) });
    await runTool(ctxFor(p), "find_work_email", "c1", args);
    expect(listStakeholders(missionId).find((x) => x.id === s.id)!.email_note).toBeNull();
  });
});

describe("holding a weak fit tidies up", () => {
  const weak = { verdict: "weak", reasons: ["No sales team"], why: "fit check" };
  it("closes tasks that now contradict the hold, and says so", async () => {
    const ctx = ctxFor(providers());
    await runTool(ctx, "create_human_task", "t1", { person: "Ada Lee", action: "Send a LinkedIn note", why: "intro" });
    const out: any = await runTool(ctx, "assess_fit", "f1", weak);
    expect(listHumanTasks(missionId)[0].status).toBe("dismissed");
    expect(out.summary).toMatch(/closed 1/i);
    expect(listEventsAfter(missionId, 0).some((e) => e.type === "task.updated")).toBe(true);
  });
  it("leaves tasks alone for any other verdict, or once the seller chose to pursue anyway", async () => {
    const ctx = ctxFor(providers());
    await runTool(ctx, "create_human_task", "t1", { person: "Ada Lee", action: "Send a LinkedIn note", why: "intro" });
    await runTool(ctx, "assess_fit", "f1", { ...weak, verdict: "partial" });
    expect(listHumanTasks(missionId)[0].status).toBe("open");
    await runTool(ctx, "assess_fit", "f2", weak);
    expect(listHumanTasks(missionId)[0].status).toBe("dismissed");
  });
});

describe("the one message the seller reads", () => {
  const ready = async () => {
    const ctx = ctxFor(providers());
    await runTool(ctx, "assess_fit", "f1", { verdict: "strong", reasons: ["fits"], why: "fit check" });
    return ctx;
  };
  it("accepts a summary of up to 100 words", async () => {
    const out: any = await runTool(await ready(), "finish_run", "c1", { state: "awaiting_seller", summary: Array(95).fill("word").join(" ") });
    expect(out.status).toBe("executed");
  });
  it("refuses a longer one and says how long it was and what to do", async () => {
    const out: any = await runTool(await ready(), "finish_run", "c1", { state: "awaiting_seller", summary: Array(160).fill("word").join(" ") });
    expect(out.status).toBe("failed");
    expect(out.summary).toMatch(/160 words/);
    expect(out.summary).toMatch(/100/);
  });
});

describe("find_work_email", () => {
  const ada = () => upsertStakeholder({ mission_id: missionId, name: "Ada Lee", title: "Staff Engineer", role_hypothesis: "potential_champion", evidence: [], confidence: "low", relationship_status: "identified", is_missing_role: false, priority: 2, profile_url: "https://l/in/ada", rationale: null });
  const args = { name: "Ada Lee", why: "about to draft the first email" };

  it("looks the person up, stores the email with its status, and shows it to the seller", async () => {
    const s = ada();
    const p = providers();
    const out: any = await runTool(ctxFor(p), "find_work_email", "c1", args);
    expect(out.status).toBe("executed");
    expect(p.enrichWorkEmail).toHaveBeenCalledWith({ linkedinUrl: "https://l/in/ada" });
    const stored = listStakeholders(missionId).find((x) => x.id === s.id)!;
    expect(stored.email).toBe("ada@acme.com");
    expect(stored.email_status).toBe("HIGH_PROBABILITY");
    expect(types()).toContain("stakeholder.updated");
  });
  it("does not spend a second credit for someone whose email is already known", async () => {
    ada();
    const p = providers();
    await runTool(ctxFor(p), "find_work_email", "c1", args);
    await runTool(ctxFor(p), "find_work_email", "c2", args);
    expect(p.enrichWorkEmail).toHaveBeenCalledTimes(1);
  });
  it("remembers a miss so the same person is not paid for twice", async () => {
    ada();
    const p = providers({ enrichWorkEmail: vi.fn(async () => null) });
    const first: any = await runTool(ctxFor(p), "find_work_email", "c1", args);
    await runTool(ctxFor(p), "find_work_email", "c2", args);
    expect(first.summary).toMatch(/no email/i);
    expect(p.enrichWorkEmail).toHaveBeenCalledTimes(1);
  });
  it("reports failure honestly and stores nothing when the provider fails", async () => {
    const s = ada();
    const p = providers({ enrichWorkEmail: vi.fn(async () => { throw new ProviderError("fullenrich", "credits exhausted", 402); }) });
    const out: any = await runTool(ctxFor(p), "find_work_email", "c1", args);
    expect(out.status).toBe("failed");
    expect(listStakeholders(missionId).find((x) => x.id === s.id)!.email).toBeNull();
  });
  it("asks the agent to record the person first instead of guessing", async () => {
    const p = providers();
    const out: any = await runTool(ctxFor(p), "find_work_email", "c1", { name: "Nobody Known", why: "try" });
    expect(out.status).toBe("failed");
    expect(out.summary).toMatch(/save_account_finding/);
    expect(p.enrichWorkEmail).not.toHaveBeenCalled();
  });
  it("caps lookups per run so one run cannot burn credits", async () => {
    const ctx = ctxFor(providers());
    for (let i = 0; i < MAX_ENRICH_PER_RUN + 1; i++) {
      upsertStakeholder({ mission_id: missionId, name: `Person ${i}`, title: "Eng", role_hypothesis: "influencer", evidence: [], confidence: "low", relationship_status: "identified", is_missing_role: false, priority: 3, profile_url: `https://l/in/person-${i}`, rationale: null });
    }
    const outs: any[] = [];
    for (let i = 0; i < MAX_ENRICH_PER_RUN + 1; i++) outs.push(await runTool(ctx, "find_work_email", `c${i}`, { name: `Person ${i}`, why: "email" }));
    expect(outs.slice(0, MAX_ENRICH_PER_RUN).every((o) => o.status === "executed")).toBe(true);
    expect(outs[MAX_ENRICH_PER_RUN].status).toBe("failed");
    expect(outs[MAX_ENRICH_PER_RUN].summary).toMatch(/limit/i);
  });
  it("puts the real address on the approval draft when it is known", async () => {
    saveProfile("demo", { products_text: "p", icp_text: "i", playbook_text: "b", rules: DEFAULT_RULES });
    const s = ada();
    await runTool(ctxFor(providers()), "find_work_email", "c1", args);
    await runTool(ctxFor(providers()), "send_message", "c2", { recipient_name: "Ada Lee", channel: "email", subject: "Re: Hi", body: "Hello", why: "reply", is_reply_to_inbound: true });
    expect(interrupt).toHaveBeenCalledWith(expect.objectContaining({ draft: expect.objectContaining({ recipient_email: "ada@acme.com" }) }));
    expect(s.id).toBeTruthy();
  });
  it("hands the real address to the mail transport only as the intended recipient", async () => {
    const s = ada();
    setStakeholderEmail(s.id, "ada@acme.com", "DELIVERABLE");
    const prior = upsertAction({ mission_id: missionId, tool_call_id: "prior", tool: "send_message", arguments: { recipient_name: "Ada Lee" }, why: "w", status: "planned" }).action;
    updateAction(prior.id, { status: "executed" });
    const p = providers();
    await runTool(ctxFor(p), "send_message", "c1", { recipient_name: "Ada Lee", channel: "email", subject: "Hi", body: "Hello", why: "follow-up" });
    expect(p.sendTestEmail).toHaveBeenCalledWith({ subject: "Hi", body: "Hello", recipientName: "Ada Lee", intendedEmail: "ada@acme.com" });
  });
});

describe("company identity", () => {
  const args = { roles_sought: ["champion"], titles: ["sales"], why: "look" };
  it("remembers the website the agent supplies, normalised, so later lookups know the company", async () => {
    await runTool(ctxFor(providers()), "find_people", "c1", { ...args, company_domain: "https://www.Acme.com/about" });
    expect(getMission(missionId)!.domain).toBe("acme.com");
  });
  it("drops people whose company only resembles the target when no domain is known", async () => {
    const p = providers({ searchPeople: vi.fn(async () => [person, { ...person, name: "Wrong Person", company: "Acmeville Daily News" }]) });
    const out: any = await runTool(ctxFor(p), "find_people", "c1", args);
    expect(out.data.people.map((x: any) => x.name)).toEqual(["Ada Lee"]);
    expect(out.summary).toMatch(/1 .*different company/i);
  });
  it("does not filter by name once a domain pins the company down", async () => {
    const p = providers({ searchPeople: vi.fn(async () => [{ ...person, company: "Acme Holdings Group" }]) });
    const out: any = await runTool(ctxFor(p), "find_people", "c1", { ...args, company_domain: "acme.com" });
    expect(out.data.people).toHaveLength(1);
  });
  it("fills in a person's LinkedIn URL from the search results when the agent leaves it out", async () => {
    await runTool(ctxFor(providers()), "find_people", "c1", args);
    await runTool(ctxFor(providers()), "save_account_finding", "c2", { name: "Ada Lee", title: "Staff Engineer", role_hypothesis: "potential_champion", evidence: [{ claim: "x" }], confidence: "low", priority: 1, why: "fits" });
    expect(listStakeholders(missionId)[0].profile_url).toBe("https://l/in/ada");
  });
});

describe("email must belong to the company", () => {
  const ada = () => upsertStakeholder({ mission_id: missionId, name: "Ada Lee", title: "Staff Engineer", role_hypothesis: "potential_champion", evidence: [], confidence: "low", relationship_status: "identified", is_missing_role: false, priority: 2, profile_url: "https://l/in/ada", rationale: null });
  it("refuses an address at a different company and does not store it", async () => {
    const s = ada();
    updateMission(missionId, { domain: "acme.com" });
    const p = providers({ enrichWorkEmail: vi.fn(async () => ({ email: "ada@acmeville-news.com", status: "DELIVERABLE" })) });
    const out: any = await runTool(ctxFor(p), "find_work_email", "c1", { name: "Ada Lee", why: "email" });
    expect(out.summary).toMatch(/different company/i);
    const stored = listStakeholders(missionId).find((x) => x.id === s.id)!;
    expect(stored.email).toBeNull();
    expect(stored.email_status).toBe("DOMAIN_MISMATCH");
    await runTool(ctxFor(p), "find_work_email", "c2", { name: "Ada Lee", why: "again" });
    expect(p.enrichWorkEmail).toHaveBeenCalledTimes(1);
  });
  it("accepts an address on a subdomain of the company", async () => {
    ada();
    updateMission(missionId, { domain: "acme.com" });
    const p = providers({ enrichWorkEmail: vi.fn(async () => ({ email: "ada@mail.acme.com", status: "DELIVERABLE" })) });
    await runTool(ctxFor(p), "find_work_email", "c1", { name: "Ada Lee", why: "email" });
    expect(listStakeholders(missionId)[0].email).toBe("ada@mail.acme.com");
  });
  it("does not retry a lookup that timed out earlier in the same run", async () => {
    ada();
    const p = providers({ enrichWorkEmail: vi.fn(async () => { throw new ProviderError("fullenrich", "timed out waiting for the lookup"); }) });
    const ctx = ctxFor(p);
    const first: any = await runTool(ctx, "find_work_email", "c1", { name: "Ada Lee", why: "email" });
    const second: any = await runTool(ctx, "find_work_email", "c2", { name: "Ada Lee", why: "retry" });
    expect(first.status).toBe("failed");
    expect(second.status).toBe("failed");
    expect(second.summary).toMatch(/timed out earlier/i);
    expect(p.enrichWorkEmail).toHaveBeenCalledTimes(1);
  });
});

describe("missing roles", () => {
  it("clears a 'not found yet' ghost once someone is recorded for that role", async () => {
    const ctx = ctxFor(providers());
    await runTool(ctx, "save_account_finding", "m1", { name: "Not found yet", role_hypothesis: "economic_buyer", evidence: [], confidence: "low", priority: 3, is_missing_role: true, why: "likely role, nobody yet" });
    expect(listStakeholders(missionId).filter((s) => s.is_missing_role)).toHaveLength(1);
    await runTool(ctx, "save_account_finding", "m2", { name: "Dana Kim", title: "VP Engineering", role_hypothesis: "Economic buyer", evidence: [{ claim: "owns budget" }], confidence: "low", priority: 2, why: "found the owner" });
    expect(listStakeholders(missionId).filter((s) => s.is_missing_role)).toHaveLength(0);
    expect(types()).toContain("stakeholder.removed");
  });
});

describe("send_message for a message the seller approved in the plan", () => {
  const ada = () => upsertStakeholder({ mission_id: missionId, name: "Ada Lee", title: "Staff Engineer", role_hypothesis: "potential_champion", evidence: [], confidence: "low", relationship_status: "identified", is_missing_role: false, priority: 1, profile_url: null, rationale: null });
  const plan = () => {
    ada();
    const r = applyPlanOps(missionId, [{ op: "add_cadence", angle: "Lead with the reason now and one easy question about the pain; follow up with a proof point.", summary: "A short sentence the seller can read.", person: "Ada Lee", why: "She leads platform.", touches: [{ day: 0, channel: "email", subject: "Build speed", body: "Hi Ada, a question about your build times." }, { day: 3, channel: "email", subject: "Build speed", body: "One more thought." }] }])[0];
    return listTouches(r.id!)[0];
  };
  const send = (over: Record<string, unknown> = {}) => ({ recipient_name: "Ada Lee", channel: "email" as const, subject: "Build speed", body: "Hi Ada, a question about your build times.", why: "first touch", ...over });

  it("sends the approved words without asking again", async () => {
    const touch = plan();
    sellerApproveTouch(touch.id);
    const p = providers();
    const out: any = await runTool(ctxFor(p), "send_message", "c1", send());
    expect(interrupt).not.toHaveBeenCalled();
    expect(out.status).toBe("executed");
    expect(p.sendTestEmail).toHaveBeenCalledTimes(1);
  });
  it("asks as usual when the message has not been approved", async () => {
    plan();
    await runTool(ctxFor(providers()), "send_message", "c1", send());
    expect(interrupt).toHaveBeenCalledTimes(1);
  });
  it("asks again when the words are not the ones the seller approved", async () => {
    const touch = plan();
    sellerApproveTouch(touch.id);
    await runTool(ctxFor(providers()), "send_message", "c1", send({ body: "Hi Ada, something else entirely." }));
    expect(interrupt).toHaveBeenCalledTimes(1);
  });
});

describe("create_human_task titles", () => {
  const long = "LinkedIn wave 1: like one or two recent public posts, then send a connection request with NO note to Scott and Chris";
  it("refuses a title that is a paragraph, and says where the detail goes", async () => {
    const out: any = await runTool(ctxFor(providers()), "create_human_task", "h-long", { person: "Ada Lee", action: long, why: "w" });
    expect(out.status).toBe("failed");
    expect(JSON.stringify(out)).toMatch(/details/);
  });
  it("refuses one task for several people, and says to make one each", async () => {
    for (const person of ["Scott Kirtland and Chris Boylan", "Scott Kirtland, Chris Boylan", "Scott Kirtland & Chris Boylan"]) {
      const out: any = await runTool(ctxFor(providers()), "create_human_task", `h-${person.length}`, { person, action: "Warm up on LinkedIn", why: "w" });
      expect(out.status).toBe("failed");
      expect(JSON.stringify(out)).toMatch(/one person/);
    }
    expect(listHumanTasks(missionId)).toHaveLength(0);
  });
  it("refuses a reason that runs on", async () => {
    const out: any = await runTool(ctxFor(providers()), "create_human_task", "h-why", { person: "Ada Lee", action: "Like her posts", why: "word ".repeat(30) });
    expect(out.status).toBe("failed");
  });
  it("keeps the how-to in details", async () => {
    const out: any = await runTool(ctxFor(providers()), "create_human_task", "h-ok", { person: "Ada Lee", action: "Warm up Ada on LinkedIn", why: "A warm-up comes before any email.", details: "Like two posts, then send the request with no note." });
    expect(out.status).toBe("handed_off");
    expect(listHumanTasks(missionId)[0].details).toBe("Like two posts, then send the request with no note.");
  });
});

describe("create_human_task, finish_run", () => {
  it("stores a human task and emits task.created", async () => {
    await runTool(ctxFor(providers()), "create_human_task", "c1", { person: "Ada Lee", action: "Comment on her post", url: "https://u", suggested_copy: "Great talk", why: "she posted" });
    expect(listHumanTasks(missionId)).toHaveLength(1);
    expect(types()).toContain("task.created");
  });
  it("records how the run ends", async () => {
    const ctx = ctxFor(providers());
    await runTool(ctx, "assess_fit", "f1", { verdict: "strong", reasons: ["fits"], why: "fit check" });
    await runTool(ctx, "finish_run", "c1", { state: "scheduled", summary: "Waiting for a reply", check_back_in_minutes: 30 });
    expect(ctx.state.finish).toEqual({ state: "scheduled", summary: "Waiting for a reply", checkBackMinutes: 30 });
  });
});

describe("per-run tool budget", () => {
  it("refuses research and send calls past the budget but still allows plan and finish", async () => {
    const p = providers();
    const ctx = ctxFor(p);
    for (let i = 0; i < MAX_RESEARCH_CALLS; i++) {
      const out: any = await runTool(ctx, "web_search", `s${i}`, { query: "q", why: "research" });
      expect(out.status).toBe("executed");
    }
    const over: any = await runTool(ctx, "web_search", "over", { query: "q", why: "research" });
    expect(over.status).toBe("failed");
    expect(over.summary).toMatch(/budget/i);
    expect(p.webSearch).toHaveBeenCalledTimes(MAX_RESEARCH_CALLS);
    const note: any = await runTool(ctx, "record_outcome", "p1", { kind: "info", title: "A fact worth keeping" });
    expect(note.status).toBe("executed");
  });
});

describe("tools that no longer exist", () => {
  it.each(["get_account_context", "create_outreach", "set_plan"])("%s is refused as unknown and touches no provider", async (name) => {
    const p = providers();
    const out: any = await runTool(ctxFor(p), name, "c1", {});
    expect(out.status).toBe("failed");
    expect(out.summary).toMatch(/Unknown tool/);
    expect(p.webSearch).not.toHaveBeenCalled();
    expect(p.searchPeople).not.toHaveBeenCalled();
  });
});

describe("the seller's rules hold at the moment of sending", () => {
  const send = (to: string, extra: Record<string, unknown> = {}) => runTool(ctxFor(providers()), "send_message", `s-${to}-${Math.random()}`, { recipient_name: to, channel: "email", subject: "Hi", body: "Hello", why: "A touch.", ...extra }) as Promise<any>;
  const person = (name: string, title = "Staff Engineer") => upsertStakeholder({ mission_id: missionId, name, title, role_hypothesis: "potential_champion", evidence: [], confidence: "low", relationship_status: "identified", is_missing_role: false, priority: 1, profile_url: null, rationale: null });

  it("never sends to two people on the same day on its own, and says to move the touch", async () => {
    saveProfile("demo", { products_text: "p", icp_text: "i", playbook_text: "b", rules: DEFAULT_RULES });
    person("Ada Lee");
    person("Tomas Berg");
    expect((await send("Ada Lee")).status).toBe("executed");
    const second = await send("Tomas Berg");
    expect(second.status).toBe("failed");
    expect(second.summary).toMatch(/Ada Lee was already contacted today/);
    expect((await send("Ada Lee")).status).toBe("executed"); // the same person again is a follow-up, not a second person
  });

  it("leaves a message the seller approves to the seller: their approval is their say", async () => {
    saveProfile("demo", { products_text: "p", icp_text: "i", playbook_text: "b", rules: DEFAULT_RULES });
    person("Ada Lee");
    person("Dana Kim", "VP Engineering");
    await send("Ada Lee");
    vi.mocked(interrupt).mockReturnValueOnce({ decision: "approve" } as any);
    expect((await send("Dana Kim", { is_reply_to_inbound: true })).status).toBe("executed");
  });

  it("sends nothing even when the seller approves a draft after the deal closed", async () => {
    saveProfile("demo", { products_text: "p", icp_text: "i", playbook_text: "b", rules: DEFAULT_RULES });
    person("Ada Lee");
    upsertAction({ mission_id: missionId, tool_call_id: "late", tool: "send_message", arguments: { recipient_name: "Ada Lee" }, why: "w", status: "awaiting_approval" });
    const [close] = applyPlanOps(missionId, [{ op: "propose_close", outcome: "lost", why: "They said no." }]);
    resolveProposal(close.id!, "accept");
    vi.mocked(interrupt).mockReturnValueOnce({ decision: "approve" } as any);
    const p = providers();
    const out: any = await runTool(ctxFor(p), "send_message", "late", { recipient_name: "Ada Lee", channel: "email", subject: "Hi", body: "Hello", why: "A touch." });
    expect(out.status).toBe("failed");
    expect(p.sendTestEmail).not.toHaveBeenCalled();
  });

  it("sends nothing and hands nothing over once the deal is closed", async () => {
    person("Ada Lee");
    const [close] = applyPlanOps(missionId, [{ op: "propose_close", outcome: "lost", why: "They said no." }]);
    resolveProposal(close.id!, "accept");
    expect((await send("Ada Lee")).summary).toMatch(/deal is closed/);
    const task: any = await runTool(ctxFor(providers()), "create_human_task", "h1", { person: "Ada Lee", action: "Call", why: "w" });
    expect(task.status).toBe("failed");
    expect(listHumanTasks(missionId)).toHaveLength(0);
  });
});

describe("people's photos", () => {
  const photo = "https://crustdata-media.s3.us-east-2.amazonaws.com/person/ada.jpg";
  const withPhoto = { ...person, photo_url: photo };

  it("travel from the search to the person Aberto records, without the agent copying anything", async () => {
    const p = providers({ searchPeople: vi.fn(async () => [withPhoto]) });
    await runTool(ctxFor(p), "find_people", "fp1", { roles_sought: ["champion"], titles: ["engineering"], why: "look" });
    await runTool(ctxFor(p), "save_account_finding", "sf1", { name: "Ada Lee", role_hypothesis: "potential_champion", evidence: [], confidence: "low", priority: 1, why: "fits" });
    expect(listStakeholders(missionId)[0].photo_url).toBe(photo);
    const saved = listEventsAfter(missionId, 0).filter((e) => e.type === "stakeholder.updated").pop()!;
    expect((saved.payload.stakeholder as any).photo_url).toBe(photo);
  });

  it("stay on the person when a later update does not have one", async () => {
    const p = providers({ searchPeople: vi.fn(async () => [withPhoto]) });
    await runTool(ctxFor(p), "find_people", "fp1", { roles_sought: ["champion"], titles: ["engineering"], why: "look" });
    await runTool(ctxFor(p), "save_account_finding", "sf1", { name: "Ada Lee", role_hypothesis: "potential_champion", evidence: [], confidence: "low", priority: 1, why: "fits" });
    upsertStakeholder({ mission_id: missionId, name: "Ada Lee", title: "Staff Engineer", role_hypothesis: "potential_champion", evidence: [], confidence: "high", relationship_status: "identified", is_missing_role: false, priority: 1, profile_url: null, rationale: null });
    expect(listStakeholders(missionId)[0].photo_url).toBe(photo);
  });

  it("are not sent to the model: the links are long and it has no use for them", () => {
    const shown = forModel("find_people", { people: [withPhoto], source: "Crustdata" }) as { people: Record<string, unknown>[] };
    expect(shown.people[0]).not.toHaveProperty("photo_url");
    expect(shown.people[0]).toMatchObject({ name: "Ada Lee", profile_url: "https://l/in/ada" });
    expect(forModel("web_search", { results: [1] })).toEqual({ results: [1] });
  });

  it("are left out for a person from the web search, which has none", async () => {
    const p = providers({ searchPeople: vi.fn(async () => []), peopleSearch: vi.fn(async () => [{ ...person, source: "exa" as const }]) });
    await runTool(ctxFor(p), "find_people", "fp1", { roles_sought: ["champion"], titles: ["engineering"], why: "look" });
    await runTool(ctxFor(p), "save_account_finding", "sf1", { name: "Ada Lee", role_hypothesis: "potential_champion", evidence: [], confidence: "low", priority: 1, why: "fits" });
    expect(listStakeholders(missionId)[0].photo_url).toBeNull();
  });
});

describe("what the framework adds to the agent", () => {
  it("shows the model only Aberto's own tools: the framework's file and sub-agent tools are removed", async () => {
    await import("@/agent/agent");
    const { getHarnessProfile } = await import("deepagents");
    const excluded = getHarnessProfile("anthropic")?.excludedTools ?? new Set<string>();
    for (const t of ["ls", "read_file", "write_file", "edit_file", "delete", "glob", "grep", "task"]) expect(excluded.has(t)).toBe(true);
  });
});
