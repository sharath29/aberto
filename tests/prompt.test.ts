import { describe, expect, it } from "vitest";
import { buildRunMessage, buildSystemPrompt, eventForAgent } from "@/agent/prompt";
import { DEFAULT_RULES } from "@/store/seller";
import { HOW_TO_WORK_AN_ACCOUNT } from "@/agent/sales-strategy";

const mission = { id: "m", company: "Acme", domain: "acme.com", goal: "Break into Acme", status: "working", thread_id: "m", last_checked_at: null, next_check_at: null, follow_up_at: null, follow_up_note: null, summary: null, created_at: "" } as const;
const profile = { products_text: "We sell CodeFlow.", icp_text: "Series B dev tool buyers.", playbook_text: "Ask me before first emails.", rules: DEFAULT_RULES, updated_at: "" };

describe("buildSystemPrompt", () => {
  it("includes the seller's own words verbatim", () => {
    const p = buildSystemPrompt({ mission: mission as any, profile, memories: [] });
    expect(p).toContain("We sell CodeFlow.");
    expect(p).toContain("Series B dev tool buyers.");
    expect(p).toContain("Ask me before first emails.");
  });
  it("lists saved preferences, and no tools that do not exist", () => {
    const p = buildSystemPrompt({ mission: mission as any, profile, memories: [{ id: "1", scope: "future", kind: "strategy", text: "No executives first.", source_mission_id: null, created_at: "" }] });
    expect(p).toContain("No executives first.");
    expect(p).not.toContain("get_account_context");
    expect(p).not.toContain("Unavailable tools");
    expect(p).not.toContain("set_plan");
  });
  it("makes the seller's tasks atomic in the general rules, whatever the playbook says", () => {
    const p = buildSystemPrompt({ mission: mission as any, profile: { ...profile, playbook_text: "" }, memories: [] });
    expect(p).toMatch(/atomic/i);
    expect(p).toMatch(/one person, one action and one day/);
    expect(HOW_TO_WORK_AN_ACCOUNT).not.toMatch(/atomic/i);
  });
  it("tells Aberto today's date, so it never has to guess one", () => {
    const p = buildSystemPrompt({ mission: mission as any, profile, memories: [], now: new Date("2026-10-26T10:00:00.000Z") });
    expect(p).toContain("Today is Monday, 26 October 2026 (2026-10-26, UTC)");
    expect(p).toMatch(/never guess one/);
  });
  it("never tells Aberto that anything is staged or a demo, so it treats every signal as real", () => {
    expect(buildSystemPrompt({ mission: mission as any, profile, memories: [] })).not.toMatch(/\bdemo\b|staged/i);
  });
});

describe("open tasks", () => {
  it("lists the seller's open tasks with ids so the agent can retire its own", () => {
    const p = buildSystemPrompt({ mission: mission as any, profile, memories: [], tasks: [{ id: "task-1", person: "William Elsbree", action: "Send a connection request" }] });
    expect(p).toContain("task-1");
    expect(p).toContain("William Elsbree");
    expect(p).toMatch(/dismiss_task/);
  });
  it("says there are none when there are none", () => {
    expect(buildSystemPrompt({ mission: mission as any, profile, memories: [] })).toMatch(/Open tasks handed to the seller[\s\S]*none/);
  });
});

describe("style rules", () => {
  it("asks for plain text and short plans so the UI stays readable", () => {
    const p = buildSystemPrompt({ mission: mission as any, profile, memories: [] });
    expect(p).toMatch(/no markdown/i);
    expect(p).toMatch(/title of at most 8 words/i);
    expect(p).toMatch(/at most 100 words/i);
    expect(p).toMatch(/do not list them/i);
    expect(p).toMatch(/never invent or guess an email address/i);
  });
});

describe("a colleague with judgment", () => {
  const base = { mission: mission as any, profile, memories: [] };
  it("frames Loki as a chief of staff who gives a verdict first and holds weak fits", () => {
    const p = buildSystemPrompt(base);
    expect(p).toMatch(/chief of staff/i);
        expect(p).toMatch(/assess_fit/);
    expect(p).toMatch(/weak/i);
    expect(p).toMatch(/lead with your recommendation/i);
  });
  it("asks for a real reason to reach out, a guess not a fact about pain, and one ask", () => {
    const p = buildSystemPrompt(base);
    expect(p).toMatch(/one real, sourced reason/i);
    expect(p).toMatch(/state a pain as a question/i);
    expect(p).toMatch(/one ask/i);
  });
  it("makes the plan match what happened, and says how to pace", () => {
    const p = buildSystemPrompt(base);
    expect(p).toMatch(/plan matches what really happened/i);
    expect(p).toMatch(/one or two people per team at a time/i);
  });
  it("tells Loki what is already decided about this account's fit", () => {
    expect(buildSystemPrompt({ ...base, fit: { verdict: "weak", overridden: false } })).toMatch(/weak fit.*held/is);
    expect(buildSystemPrompt({ ...base, fit: { verdict: "weak", overridden: true } })).toMatch(/chose to pursue/i);
    expect(buildSystemPrompt(base)).toMatch(/not assessed yet/i);
  });
});

describe("what the seller reads", () => {
  const base = { mission: mission as any, profile, memories: [] };
  it("makes the finish summary the only message and puts the answer first", () => {
    const p = buildSystemPrompt(base);
    expect(p).toMatch(/only message the seller sees/i);
    expect(p).toMatch(/first sentence answers it/i);
  });
  it("has Aberto save what an angle or message leans on as evidence with its link, so the seller can open it", () => {
    expect(buildSystemPrompt(base)).toMatch(/must already be saved in that person's evidence with its link/i);
  });
  it("has Aberto write its question as its own last paragraph, with the context the card needs", () => {
    const p = buildSystemPrompt(base);
    expect(p).toMatch(/its own last paragraph/i);
    expect(p).toMatch(/context that stand alone/i);
    expect(p).toMatch(/name the people and options/i);
  });
  it("keeps a mission to one account and sends new companies to a new mission", () => {
    const p = buildSystemPrompt(base);
    expect(p).toMatch(/one account/i);
    expect(p).toMatch(/suggest_new_mission/);
  });
  it("warns about masked names", () => {
    expect(buildSystemPrompt(base)).toMatch(/only an initial/i);
  });
});

describe("the strong defaults every seller gets", () => {
  const p = HOW_TO_WORK_AN_ACCOUNT;
  it("reaches teams in waves, the people closest to the pain first and the most senior last, never two people on one day", () => {
    expect(p).toMatch(/WHO TO REACH, IN WHAT ORDER/);
    expect(p).toMatch(/Sell bottoms-up, not top-down/);
    expect(p).toMatch(/Start at the bottom of the hierarchy/);
    expect(p).toMatch(/The people who would use it \(the practitioners and analysts who do the work\), and their direct manager/);
    expect(p).toMatch(/The most senior people last/);
    expect(p).toMatch(/Never contact two people at one company on the same day/);
  });
  it("warms people up on LinkedIn before any email: liked posts, a request with no note, no pitch, executives only after two colleagues accept", () => {
    expect(p).toMatch(/LINKEDIN IS FOR RELATIONSHIPS, NEVER FOR SELLING/);
    expect(p).toMatch(/connection requests with no note/);
    expect(p).toMatch(/like one or two recent posts/i);
    expect(p).toMatch(/never say what the seller sells, never ask for a meeting on LinkedIn/);
    expect(p).toMatch(/at least two other people from their company have accepted/);
    expect(p).toMatch(/at least three business days, or they have accepted/);
  });
  it("writes the way a good rep writes: casual, lowercase short subjects, 40 to 70 words, one reason, one question, an example not to be reused", () => {
    expect(p).toMatch(/casual and friendly/);
    expect(p).toMatch(/all lowercase, two to five words/);
    expect(p).toMatch(/40 to 70 words and never more than 90/);
    expect(p).toMatch(/yes or no/);
    expect(p).toMatch(/worked example under Mechanics/);
  });
  it("still writes an honest opener when a person has no signal of their own", () => {
    expect(p).toMatch(/then, when there is nothing, an honest role-level reason/i);
    expect(p).toMatch(/never invent a signal to seem personal/i);
  });
  it("knows what to do with each kind of reply, and with a meeting that happened", () => {
    expect(p).toMatch(/Interested: offer twenty minutes and two times/);
    expect(p).toMatch(/Not now: ask when to come back/);
    expect(p).toMatch(/Wrong person: thank them and ask who the right person is/);
    expect(p).toMatch(/draft a short recap/);
  });
  it("is still about selling and names no tool", () => {
    for (const tool of ["send_message", "plan_work", "find_people", "set_brief", "add_cadence", "create_human_task"]) expect(p).not.toContain(tool);
  });
  it("tells Aberto a seller with no preferences written still gets all of it, and that what they do write wins", () => {
    const empty = buildSystemPrompt({ mission: mission as any, profile: { ...profile, playbook_text: "" }, memories: [] });
    expect(empty).toMatch(/none given: use the general approach below/);
    expect(empty).toMatch(/WHO TO REACH, IN WHAT ORDER/);
    expect(buildSystemPrompt({ mission: mission as any, profile, memories: [] })).toMatch(/where these differ from the general approach below, follow them/);
  });
});

describe("buildRunMessage", () => {
  it("shows a staged event to Aberto as an ordinary signal, with nothing that gives it away", () => {
    const m = buildRunMessage(mission as any, { kind: "heartbeat", events: [{ seq: 4, mission_id: "m", type: "signal.demo", payload: { summary: "Priya spoke about migrations", source_url: "https://x", label: "DEMO" }, is_demo: true, processed_at: null, created_at: "2026-10-18" }] });
    expect(m).toContain("signal: ");
    expect(m).toContain("Priya spoke about migrations");
    expect(m).not.toMatch(/demo/i);
  });
  it("tells Aberto where the seller was when they wrote, so 'this' means something", () => {
    const m = buildRunMessage(mission as any, { kind: "seller_message", text: "Make it shorter", context: { kind: "touch", label: "Email 2 to Priya Nair", id: "t-9" } });
    expect(m).toContain("The seller says: Make it shorter");
    expect(m).toContain("Email 2 to Priya Nair");
    expect(m).toContain("t-9");
    expect(buildRunMessage(mission as any, { kind: "seller_message", text: "Hi" })).toBe("The seller says: Hi");
  });
  it("shows a LinkedIn reply without the note about the test profile", () => {
    expect(eventForAgent({ type: "reply.linkedin", payload: { from: "Ada", text: "hi", via: "your test profile" } })).toEqual({ type: "reply", payload: { from: "Ada", text: "hi" } });
  });
});

describe("the sales strategy is separate from the general rules", () => {
  const base = { mission: mission as any, profile: { ...profile, products_text: "PRODUCTS-TEXT", icp_text: "ICP-TEXT", playbook_text: "PLAYBOOK-TEXT" }, memories: [{ id: "1", scope: "account", kind: "strategy", text: "CORRECTION-TEXT", source_mission_id: null, created_at: "" }] as any };
  const p = buildSystemPrompt(base);

  it("names no tools and no product mechanics, so it can be read and changed as a description of selling", () => {
    const tools = ["send_message", "find_people", "find_work_email", "assess_fit", "set_brief", "set_plan", "plan_work", "add_cadence", "add_task", "finish_run", "create_human_task", "dismiss_task", "record_outcome", "suggest_new_mission", "save_account_finding", "propose_close", "ask_seller"];
    for (const t of tools) expect(HOW_TO_WORK_AN_ACCOUNT).not.toContain(t);
    expect(HOW_TO_WORK_AN_ACCOUNT).not.toMatch(/\bJSON\b|database|heartbeat|event log/i);
  });

  it("keeps the agent generic and resourceful: a missing tool or piece of data is a puzzle, and it is not tied to any one role or example", () => {
    expect(HOW_TO_WORK_AN_ACCOUNT).toMatch(/WHEN SOMETHING IS MISSING/);
    expect(HOW_TO_WORK_AN_ACCOUNT).toMatch(/never a reason to stop/);
    expect(HOW_TO_WORK_AN_ACCOUNT).toMatch(/first look for another way to get the same result/);
    expect(HOW_TO_WORK_AN_ACCOUNT).toMatch(/REACHING SOMEONE WHO IS HARD TO REACH/);
    expect(HOW_TO_WORK_AN_ACCOUNT).toMatch(/Never fill a gap by inventing/);
    // The approach is general. It does not name the roles of one seller's world.
    expect(HOW_TO_WORK_AN_ACCOUNT).not.toMatch(/\bCRO\b|Head of Sales|GTM/);
  });

  it("folds everything the seller wrote about how they sell into the strategy: what they sell, who to, how they work, and their corrections", () => {
    const strategy = p.slice(p.indexOf("# Sales strategy"), p.indexOf("# General rules"));
    for (const words of ["PRODUCTS-TEXT", "ICP-TEXT", "PLAYBOOK-TEXT", "CORRECTION-TEXT"]) expect(strategy).toContain(words);
    expect(p.indexOf("PRODUCTS-TEXT")).toBeLessThan(p.indexOf("## How to work an account"));
    expect(p.split("PLAYBOOK-TEXT")).toHaveLength(2); // said once, in the strategy, not repeated elsewhere
  });

  it("keeps the general rules out of the strategy and the strategy out of the general rules", () => {
    const strategy = p.slice(p.indexOf("# Sales strategy"), p.indexOf("# General rules"));
    const general = p.slice(p.indexOf("# General rules"), p.indexOf("# This mission right now"));
    for (const heading of ["READ THE ACCOUNT BEFORE TOUCHING IT", "CHOOSE THE ROUTE TO THE WIN", "TURN THE ROUTE INTO TASKS", "OUTREACH IS A CADENCE, NEVER ONE EMAIL", "WHEN THINGS HAPPEN", "ENDING THE DEAL", "EARN EVERY MESSAGE"]) {
      expect(strategy).toContain(heading);
      expect(general).not.toContain(heading);
    }
    for (const heading of ["WHAT COMES FIRST", "HONESTY", "YOUR FIRST PIECE OF WORK", "TALKING TO THE SELLER", "# Approval rules", "# Mechanics"]) {
      expect(general).toContain(heading);
      expect(strategy).not.toContain(heading);
    }
  });

  it("tells Aberto to say only what its sources say, for any kind of source, without naming one", () => {
    const earn = p.slice(p.indexOf("EARN EVERY MESSAGE"), p.indexOf("# General rules"));
    expect(earn).toMatch(/only words you actually read/i);
    expect(earn).toMatch(/never complete, extend or guess the rest/i);
    expect(earn).toMatch(/who the seller is and what they do/i);
    expect(earn).not.toMatch(/\bpost\b/i);
  });

  it("puts the state of this mission last, where the agent reads it freshest", () => {
    expect(p.indexOf("# This mission right now")).toBeGreaterThan(p.indexOf("# General rules"));
    expect(p.indexOf("## The plan as it stands")).toBeGreaterThan(p.indexOf("# This mission right now"));
  });
});


describe("what the model is shown beyond the rules", () => {
  const base = { mission: mission as any, profile, memories: [] };
  const person = (over: Record<string, unknown>) => ({ id: "s1", mission_id: "m", name: "Scott Kirtland", title: "Enterprise Account Executive", role_hypothesis: "potential_champion", evidence: [{ claim: "Posted that Ketch is adding to the enterprise team", source_url: "https://example.com/p" }], confidence: "medium", relationship_status: "identified", is_missing_role: false, priority: 1, prev_priority: null, profile_url: null, rationale: null, email: null, email_status: null, email_note: null, photo_url: null, updated_at: "", ...over }) as any;

  it("says who the seller is when it is given, and never to invent it when it is not", () => {
    const given = buildSystemPrompt({ ...base, profile: { ...profile, seller_name: "Jo Park", seller_company: "Brightside", seller_intro: "We help new sellers ramp faster." } });
    expect(given).toContain("Name: Jo Park");
    expect(given).toContain("Company: Brightside");
    expect(given).toContain("In one line: We help new sellers ramp faster.");
    const blank = buildSystemPrompt(base);
    expect(blank).toMatch(/Not given\. Introduce the seller by what the product description says/);
    expect(blank).toMatch(/never invent one/);
  });
  it("tells the model that 'I' in the seller's words is the seller, not Aberto", () => {
    expect(buildSystemPrompt(base)).toMatch(/"I", "we" and "my" in them mean the seller, never you/);
  });
  it("shows the brief, the people with where each stands, and what happened lately", () => {
    const p = buildSystemPrompt({
      ...base,
      brief: { mission_id: "m", headline: "A privacy software company hiring sellers", sections: [{ label: "Why they fit", text: "Sales is growing.", basis: "inferred" }], updated_at: "" },
      people: [person({}), person({ id: "s2", name: "Dana Kim", relationship_status: "meeting_held", email: "d@x.com", priority: 2 }), person({ id: "s3", name: "", is_missing_role: true, role_hypothesis: "economic_buyer", priority: 3 })],
      history: [{ seq: 1, mission_id: "m", type: "timeline.outcome", payload: { kind: "meeting", title: "Call with Scott", person: "Scott Kirtland" }, is_demo: false, processed_at: null, created_at: "2026-10-27T10:00:00Z" }, { seq: 2, mission_id: "m", type: "signal.demo", payload: { summary: "Scott changed jobs", label: "DEMO" }, is_demo: true, processed_at: null, created_at: "2026-10-28T10:00:00Z" }],
    });
    expect(p).toContain("Headline: A privacy software company hiring sellers");
    expect(p).toContain("- Why they fit (inferred): Sales is growing.");
    expect(p).toMatch(/- Scott Kirtland, Enterprise Account Executive \| potential champion, medium confidence \| priority 1 \| not contacted yet \| evidence: Posted that Ketch is adding to the enterprise team <https:\/\/example.com\/p>/);
    expect(p).toMatch(/- Dana Kim, .* meeting held \| work email known/);
    expect(p).toContain("- missing role: economic buyer (priority 3)");
    expect(p).toContain("2026-10-27 meeting: Call with Scott (Scott Kirtland)");
    expect(p).toContain("2026-10-28 signal: Scott changed jobs");
    expect(p).not.toMatch(/demo/i);
  });
  it("has empty states that say so", () => {
    const p = buildSystemPrompt(base);
    expect(p).toContain("- not written yet");
    expect(p).toContain("- nobody recorded yet");
    expect(p).toContain("- nothing yet");
  });
  it("ends on what has to be true before finishing, so it is the last thing read", () => {
    const p = buildSystemPrompt(base).trimEnd();
    expect(p.endsWith("- Then call finish_run.")).toBe(true);
    expect(p).toMatch(/# Before you finish[\s\S]*Every person you are working has a sequence with an angle/);
  });
  it("gives the order of work, a worked example, and leaves the code's word limit to the code", () => {
    const p = buildSystemPrompt(base);
    expect(p).toMatch(/In this order:\n1\. Research the company now/);
    expect(p).toMatch(/## A worked example \(the shape only; never reuse its names or words\)/);
    expect(p).not.toMatch(/220 words/);
  });
  it("renders the approval of replies as a sentence either way", () => {
    expect(buildSystemPrompt(base)).toMatch(/Replies to people who wrote in: drafted for the seller to approve/);
    expect(buildSystemPrompt({ ...base, profile: { ...profile, rules: { ...DEFAULT_RULES, approve_replies: false } } })).toMatch(/Replies to people who wrote in: you send them yourself/);
    expect(buildSystemPrompt(base)).not.toMatch(/: true|: false/);
  });
  it("builds a small first play by default, so it is ready fast", () => {
    const p = buildSystemPrompt(base);
    expect(p).toMatch(/at most three people, from at least two teams/);
    expect(p).toMatch(/one add_cadence for each person you will work \(at most three, four touches each\)/);
    expect(p).toMatch(/A sequence is four touches by default/);
    expect(p).toMatch(/Everything after it is one task that waits for its condition/);
    expect(p).toMatch(/Call plan_work once per person, most important first/);
    expect(p).toMatch(/Map the whole buying group: search for people across every team that matters/);
    expect(p).toMatch(/record with save_account_finding every relevant person you find/);
    expect(p).toMatch(/Map many people, but start the play small/);
    expect(p).toMatch(/Write it once; rewrite it later only when a signal/);
  });
  it("never mentions a demo anywhere in what the model reads", () => {
    expect(buildSystemPrompt({ ...base, profile: { ...profile, playbook_text: "" } })).not.toMatch(/\bdemo\b/i);
  });
  it("lets the seller's own words ask for more than two tasks", () => {
    expect(buildSystemPrompt(base)).toMatch(/never more than two unless the seller's own words ask for more/);
  });
});
