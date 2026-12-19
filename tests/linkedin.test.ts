import { beforeEach, describe, expect, it, vi } from "vitest";
import { resetDbForTests } from "@/store/db";
import { createMission } from "@/store/missions";
import { getStakeholder, upsertStakeholder, setRelationshipStatus } from "@/store/people";
import { listEventsAfter } from "@/store/events";
import { getResource, getTouch } from "@/store/linkedin";
import { ACCEPTED_BRANCH, buildSequence, campaignName, validateSequence, type TouchType } from "@/linkedin/sequences";
import { ensureTouchCampaign } from "@/linkedin/resources";
import { linkedinTransportReady, queueLinkedInTouch } from "@/linkedin/transport";
import { applyHeyReachEvent } from "@/linkedin/events";
import type { HeyReachClient } from "@/providers/heyreach";

function fakeClient(over: Partial<HeyReachClient> = {}): HeyReachClient {
  return {
    listAccounts: vi.fn(async () => [{ id: 7, name: "Sam", connected: true }, { id: 8, name: "Other", connected: true }]),
    createList: vi.fn(async () => 5),
    addLeadToList: vi.fn(async () => undefined),
    createCampaign: vi.fn(async () => 42),
    startCampaign: vi.fn(async () => undefined),
    registerWebhooks: vi.fn(async () => ["w1", "w2", "w3", "w4"]),
    getCampaignSequence: vi.fn(async () => null),
    ...over,
  };
}

let missionId: string;
const person = () => upsertStakeholder({ mission_id: missionId, name: "Priya Nair", title: "Staff Engineer", role_hypothesis: "potential_champion", evidence: [], confidence: "low", relationship_status: "identified", is_missing_role: false, priority: 1, profile_url: "https://www.linkedin.com/in/priya-real", rationale: null });

beforeEach(() => {
  process.env.LOKI_DB_PATH = ":memory:";
  process.env.HEYREACH_API_KEY = "k";
  process.env.LOKI_LINKEDIN_TEST_PROFILE = "https://www.linkedin.com/in/my-test-profile";
  delete process.env.LOKI_LINKEDIN_ACCOUNT_IDS;
  delete process.env.LOKI_PUBLIC_URL;
  resetDbForTests();
  missionId = createMission({ company: "Acme", goal: "g" }).id;
});

describe("hidden sequences", () => {
  const types: TouchType[] = ["connect", "connect_followup", "message"];
  it.each(types)("%s is a valid HeyReach sequence", (type) => {
    expect(validateSequence(buildSequence(type))).toEqual([]);
  });
  it("names campaigns within HeyReach's 50 character limit", () => {
    for (const type of types) expect(campaignName(type).length).toBeLessThanOrEqual(50);
  });
  it("sends the follow-up only on the branch taken once the person connected", () => {
    const first = buildSequence("connect_followup");
    const request: any = (function find(node: any): any { return node?.nodeType === "CONNECTION_REQUEST" ? node : find(node?.unconditionalNode) ?? find(node?.conditionalNode); })(first);
    const accepted = request[ACCEPTED_BRANCH];
    expect(accepted.nodeType).toBe("MESSAGE");
    expect(accepted.payload.messages).toEqual(["{{loki_followup}}"]);
  });
  it("never includes the implicit START node and always ends every path", () => {
    expect(JSON.stringify(buildSequence("message"))).not.toContain('"START"');
  });
  it("rejects a sequence that breaks HeyReach's rules", () => {
    expect(validateSequence({ nodeType: "VIEW_PROFILE" } as any).join(" ")).toMatch(/END/);
    expect(validateSequence({ nodeType: "CONNECTION_REQUEST", payload: { messages: ["x"], fallbackMessage: "y" }, unconditionalNode: { nodeType: "END" } } as any).join(" ")).toMatch(/both branches/i);
    expect(validateSequence({ nodeType: "START", unconditionalNode: { nodeType: "END" } } as any).join(" ")).toMatch(/START/);
    const longNote = { nodeType: "CONNECTION_REQUEST", payload: { messages: ["x".repeat(301)], fallbackMessage: "y" }, unconditionalNode: { nodeType: "END" }, conditionalNode: { nodeType: "END" } };
    expect(validateSequence(longNote as any).join(" ")).toMatch(/300/);
  });
});

describe("hidden resources", () => {
  it("creates the list and campaign once per touch type, then reuses them without any network call", async () => {
    const client = fakeClient();
    const a = await ensureTouchCampaign("connect", client);
    const b = await ensureTouchCampaign("connect", client);
    expect(a).toEqual({ listId: 5, campaignId: 42 });
    expect(b).toEqual(a);
    expect(client.createList).toHaveBeenCalledTimes(1);
    expect(client.createCampaign).toHaveBeenCalledTimes(1);
    expect(client.startCampaign).toHaveBeenCalledWith(42);
    expect(getResource(`campaign:connect:v1`)).toMatchObject({ list_id: 5, campaign_id: 42 });
  });
  it("sends from one connected account unless told otherwise", async () => {
    const client = fakeClient();
    await ensureTouchCampaign("message", client);
    expect((client.createCampaign as any).mock.calls[0][0].accountIds).toEqual([7]);
    process.env.LOKI_LINKEDIN_ACCOUNT_IDS = "7, 8";
    await ensureTouchCampaign("connect", client);
    expect((client.createCampaign as any).mock.calls[1][0].accountIds).toEqual([7, 8]);
  });
  it("explains clearly when no LinkedIn account is connected", async () => {
    const client = fakeClient({ listAccounts: vi.fn(async () => [{ id: 7, name: "Sam", connected: false }]) });
    await expect(ensureTouchCampaign("connect", client)).rejects.toThrow(/no linkedin account is connected/i);
    expect(client.createCampaign).not.toHaveBeenCalled();
  });
  it("creates only once when two touches arrive at the same moment", async () => {
    const client = fakeClient();
    await Promise.all([ensureTouchCampaign("connect", client), ensureTouchCampaign("connect", client)]);
    expect(client.createCampaign).toHaveBeenCalledTimes(1);
  });
  it("keeps what it created when starting fails, so the next touch only retries the start", async () => {
    const start = vi.fn().mockRejectedValueOnce(new Error("cannot start")).mockResolvedValueOnce(undefined);
    const client = fakeClient({ startCampaign: start });
    await expect(ensureTouchCampaign("connect", client)).rejects.toThrow("cannot start");
    expect(getResource("campaign:connect:v1")).toMatchObject({ campaign_id: 42, started: false });
    await expect(ensureTouchCampaign("connect", client)).resolves.toEqual({ listId: 5, campaignId: 42 });
    expect(client.createCampaign).toHaveBeenCalledTimes(1);
    expect(start).toHaveBeenCalledTimes(2);
    expect(getResource("campaign:connect:v1")).toMatchObject({ started: true });
  });
});

describe("queueing a touch", () => {
  it("is only ready with a key and a test profile", () => {
    expect(linkedinTransportReady()).toBe(true);
    delete process.env.LOKI_LINKEDIN_TEST_PROFILE;
    expect(linkedinTransportReady()).toBe(false);
  });
  it("sends to the test profile, never the prospect, and carries the approved text as custom fields", async () => {
    const s = person();
    const client = fakeClient();
    const out = await queueLinkedInTouch({ missionId, stakeholderId: s.id, touchType: "connect_followup", note: "Hi Priya, loved your build talk.", followup: "Thanks for connecting. Quick idea on CI time?" }, { client });
    const lead = (client.addLeadToList as any).mock.calls[0];
    expect(lead[0]).toBe(5);
    expect(lead[1].profileUrl).toBe("https://www.linkedin.com/in/my-test-profile");
    expect(JSON.stringify(lead)).not.toContain("priya-real");
    expect(lead[1].customFields).toMatchObject({ loki_note: "Hi Priya, loved your build talk.", loki_followup: "Thanks for connecting. Quick idea on CI time?", loki_touch: out.touchId });
    const touch = getTouch(out.touchId)!;
    expect(touch).toMatchObject({ status: "queued", target_url: "https://www.linkedin.com/in/my-test-profile", intended_url: "https://www.linkedin.com/in/priya-real", touch_type: "connect_followup" });
  });
  it("refuses a connection note over LinkedIn's 300 characters", async () => {
    const s = person();
    await expect(queueLinkedInTouch({ missionId, stakeholderId: s.id, touchType: "connect", note: "x".repeat(301) }, { client: fakeClient() })).rejects.toThrow(/300/);
  });
  it("needs a follow-up text for a touch that promises one", async () => {
    const s = person();
    await expect(queueLinkedInTouch({ missionId, stakeholderId: s.id, touchType: "connect_followup", note: "Hi" }, { client: fakeClient() })).rejects.toThrow(/follow-up/i);
  });
  it("refuses when LinkedIn is not set up, instead of pretending", async () => {
    delete process.env.LOKI_LINKEDIN_TEST_PROFILE;
    const s = person();
    await expect(queueLinkedInTouch({ missionId, stakeholderId: s.id, touchType: "connect", note: "Hi" }, { client: fakeClient() })).rejects.toThrow(/not set up/i);
  });
});

describe("what HeyReach tells us", () => {
  async function queued(touchType: TouchType = "connect_followup") {
    const s = person();
    const out = await queueLinkedInTouch({ missionId, stakeholderId: s.id, touchType, note: "Hi", followup: "Thanks" }, { client: fakeClient() });
    return { s, touchId: out.touchId };
  }
  const payload = (eventType: string, extra: Record<string, unknown> = {}) => ({ eventType, lead: { profileUrl: "https://www.linkedin.com/in/my-test-profile/" }, campaign: { id: 42 }, ...extra });

  it("moves the touch and the relationship only when the request really went out", async () => {
    const { s, touchId } = await queued();
    expect(applyHeyReachEvent(payload("connection_request_sent")).handled).toBe(true);
    expect(getTouch(touchId)!.status).toBe("connection_sent");
    expect(getStakeholder(s.id)!.relationship_status).toBe("contacted");
    expect(listEventsAfter(missionId, 0).some((e) => e.type === "linkedin.touch" && (e.payload as any).status === "connection_sent")).toBe(true);
  });
  it("records an acceptance without claiming more than happened", async () => {
    const { s, touchId } = await queued();
    applyHeyReachEvent(payload("connection_request_sent"));
    applyHeyReachEvent(payload("connection_request_accepted"));
    expect(getTouch(touchId)!.status).toBe("connected");
    expect(getStakeholder(s.id)!.relationship_status).toBe("contacted");
  });
  it("turns a reply into a real reply event and moves the person to replied", async () => {
    const { s, touchId } = await queued();
    applyHeyReachEvent(payload("connection_request_sent"));
    applyHeyReachEvent(payload("message_reply_received", { message: { body: "Sure, let's talk Tuesday." } }));
    expect(getTouch(touchId)!.status).toBe("replied");
    expect(getStakeholder(s.id)!.relationship_status).toBe("replied");
    const reply = listEventsAfter(missionId, 0).find((e) => e.type === "reply.linkedin")!;
    expect(reply.is_demo).toBe(false);
    expect(reply.payload).toMatchObject({ from: "Priya Nair", text: "Sure, let's talk Tuesday.", via: "your test profile" });
  });
  it("accepts either spelling of an event name and ignores ones it does not know", async () => {
    await queued();
    expect(applyHeyReachEvent({ ...payload("ConnectionRequestSent") }).handled).toBe(true);
    expect(applyHeyReachEvent(payload("something_else")).handled).toBe(false);
  });
  it("ignores an event for a profile Loki never touched", async () => {
    await queued();
    expect(applyHeyReachEvent({ eventType: "message_reply_received", lead: { profileUrl: "https://www.linkedin.com/in/stranger" } }).handled).toBe(false);
  });
  it("does not skip a relationship step when a reply arrives first", async () => {
    const { s } = await queued();
    applyHeyReachEvent(payload("message_reply_received", { message: { body: "hi" } }));
    expect(getStakeholder(s.id)!.relationship_status).toBe("replied");
    void setRelationshipStatus;
  });
});

describe("a connection request with no note", () => {
  it("sends the request with no message at all, after viewing the profile and liking a recent post", () => {
    const seq = buildSequence("connect_plain");
    expect(validateSequence(seq)).toEqual([]);
    const like = seq.unconditionalNode!;
    expect(seq.nodeType).toBe("VIEW_PROFILE");
    expect(like.nodeType).toBe("LIKE_POST");
    const request = like.unconditionalNode!;
    expect(request.nodeType).toBe("CONNECTION_REQUEST");
    expect(request.payload).not.toHaveProperty("messages");
    expect(request.payload).not.toHaveProperty("fallbackMessage");
    expect(campaignName("connect_plain")).toBe("loki-connect-plain-v1");
  });
  it("is queued for the person like any other touch, with no note stored", async () => {
    process.env.HEYREACH_API_KEY = "k";
    process.env.LOKI_LINKEDIN_TEST_PROFILE = "https://www.linkedin.com/in/test-me";
    const s = person();
    const client = fakeClient();
    await queueLinkedInTouch({ missionId, stakeholderId: s.id, touchType: "connect_plain" }, { client });
    const [, lead] = (client.addLeadToList as any).mock.calls[0];
    expect(lead.customFields).not.toHaveProperty("loki_note");
  });
});
