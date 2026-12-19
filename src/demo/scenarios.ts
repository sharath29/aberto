import { RELATIONSHIP_ORDER, type RelationshipStatus, type Stakeholder } from "@/types";

/**
 * Demo scenarios that follow the account's story: one person at a time, from the first touch to a yes. Each stage offers what
 * really happens to a rep at that point, the good and the tough. A reply goes in as that person's reply, so it stops their
 * sequence the way a real one would; an update is the seller telling Aberto what happened. Staging one moves the story on.
 */

export type StoryStage = "first_touch" | "replied" | "booked" | "met" | "champion" | "yes" | "signed";

export const STORY_STAGES: { id: Exclude<StoryStage, "signed">; label: string }[] = [
  { id: "first_touch", label: "Reach out" },
  { id: "replied", label: "Replied" },
  { id: "booked", label: "Call booked" },
  { id: "met", label: "Met" },
  { id: "champion", label: "Champion" },
  { id: "yes", label: "Yes" },
];

export interface Scenario {
  id: string;
  /** good: the account is moving. tough: something a rep would rather not hear. */
  tone: "good" | "tough";
  kind: "reply" | "update";
  label: string;
  text: string;
  /** The person the story follows. A reply is from them. */
  about: { id: string; name: string };
  /** The happy path: click this one at each stage to walk the whole story. */
  next?: boolean;
  /** Where the person stands once this has happened. */
  advances?: RelationshipStatus;
  /** Someone they handed the conversation to: the story follows them next. */
  refers_to?: { id: string; name: string };
  /** The org facts this teaches the account's graph, exactly as stated: no model reads them, so nothing extra is invented. */
  graph?: DemoFact[];
  /** A change only the graph's own reading can record, such as someone leaving: the words go to it as the seller's note. */
  graph_note?: boolean;
  /** After this the person is out of the story: they said no, left, or cannot be reached. */
  ends?: boolean;
  /** A stage this reaches that their relationship status alone does not show: a call booked, a yes, a signature. */
  marks?: "booked" | "yes" | "signed";
  /** Written by the model from Aberto's play rather than taken from the script: what it does, and the step of the play it reacts to. */
  from_play?: { effect: PlayEffect; step: string | null };
}

/** What a scenario written from the play may do to the person it is about. The code, not the model, decides what each one means. */
export const PLAY_EFFECTS = ["none", "replied", "booked", "met", "champion", "yes", "signed", "handed_off", "out", "left"] as const;
export type PlayEffect = (typeof PLAY_EFFECTS)[number];

/** Which effects make sense where a person's story is: a call is held only once it is booked, a yes only comes from a champion. */
export const EFFECTS_AT: Record<StoryStage, PlayEffect[]> = {
  first_touch: ["none", "replied", "booked", "handed_off", "out", "left"],
  replied: ["none", "booked", "handed_off", "out", "left"],
  booked: ["none", "met", "handed_off", "out", "left"],
  met: ["none", "champion", "handed_off", "out", "left"],
  champion: ["none", "yes", "handed_off", "out", "left"],
  yes: ["none", "signed", "out", "left"],
  signed: ["none"],
};

/** What each effect does when the scenario is staged. */
export function effectFields(effect: PlayEffect): Pick<Scenario, "advances" | "marks" | "ends" | "graph_note"> {
  switch (effect) {
    case "replied": return { advances: "replied" };
    case "booked": return { advances: "replied", marks: "booked" };
    case "met": return { advances: "meeting_held" };
    case "champion": return { advances: "confirmed_advocate" };
    case "yes": return { marks: "yes" };
    case "signed": return { marks: "signed" };
    case "out": return { ends: true };
    case "left": return { ends: true, graph_note: true };
    default: return {};
  }
}

/**
 * One fact for the graph. To keep the graph small and tidy, facts only ever name the people Aberto found, the account, the
 * seller's own company (standing for the deal) and two shared topics. Anything else a scenario says stays out of the graph.
 */
export interface DemoFact {
  from: { name: string; type: "Person" };
  relation: "REPORTS_TO" | "OWNS" | "INTRODUCED" | "CHAMPIONS" | "CAN_BLOCK";
  to: { name: string; type: "Person" | "Topic" | "Company" };
  fact: string;
  basis: "known" | "inferred";
  confidence: number;
  /** Where it came from, in two to four words, when that is not simply the reply or the seller's report. */
  source?: string;
}

/** The only topics demo facts create: the two things a buying group is organised around. */
export const DEMO_TOPICS = { budget: "Vendor budget", security: "Security review" } as const;

/** A scenario the seller already staged, read back from the event log. */
export interface StagedScenario {
  scenario: string;
  person_id: string;
  to_id?: string | null;
  /** The scenario took them out of the story. */
  ends?: boolean;
  marks?: Scenario["marks"];
}

export interface Story {
  person: { id: string; name: string; title: string | null } | null;
  stage: StoryStage | null;
  scenarios: Scenario[];
  /** Why there is nothing to click, when there is not. */
  note?: string;
  /** The scenarios were written from Aberto's play rather than taken from the script. */
  from_play?: boolean;
}

/** Scenarios after which the person is out of the story: they said no, left, or cannot be reached. */
const ENDS_THEIR_STORY = new Set(["not-now", "stop", "bounced", "pushed", "left"]);

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
const day = (d: Date) => d.toLocaleDateString("en-US", { month: "long", day: "numeric", timeZone: "UTC" });
const rank = (s: RelationshipStatus) => RELATIONSHIP_ORDER.indexOf(s);
const ref = (p: Stakeholder) => ({ id: p.id, name: p.name });
const described = (p: Stakeholder) => `${p.name}${p.title ? ` (${p.title})` : ""}`;

/** Whether a step of the play is about this person: it names them, or its title does (a call "with Gareth"). */
export function stepIsAbout(step: { person: string | null; title: string }, p: Pick<Stakeholder, "name">): boolean {
  if (step.person && norm(step.person) === norm(p.name)) return true;
  const title = ` ${norm(step.title)} `;
  const first = norm(p.name).split(" ")[0];
  return title.includes(` ${norm(p.name)} `) || (first.length >= 3 && title.includes(` ${first} `));
}

/** The people the story is done with: they said no, left, or cannot be reached. */
export function outOfStory(history: StagedScenario[]): Set<string> {
  return new Set(history.filter((h) => h.ends || ENDS_THEIR_STORY.has(h.scenario)).map((h) => h.person_id));
}

/** Where one person's story stands: their relationship status, plus what only the story knows (a call booked, a yes, a signature). */
export function stageOf(p: Stakeholder, history: StagedScenario[], meetings: { person: string | null; title: string }[] = []): StoryStage {
  const mine = history.filter((h) => h.person_id === p.id);
  const reached = (id: string, mark: NonNullable<Scenario["marks"]>) => mine.some((h) => h.scenario === id || h.marks === mark);
  const status = p.relationship_status;
  if (status === "confirmed_advocate") return reached("signed", "signed") ? "signed" : reached("buyer-yes", "yes") ? "yes" : "champion";
  if (status === "meeting_held") return "met";
  if (reached("call-booked", "booked") || meetings.some((m) => stepIsAbout(m, p))) return "booked";
  return status === "replied" ? "replied" : "first_touch";
}

export function buildStory(i: {
  company: string;
  people: Stakeholder[];
  sequenced: string[];
  history: StagedScenario[];
  /** Calls on Aberto's play that are still to happen. One with the lead means a call is booked, whoever booked it. */
  meetings?: { person: string | null; title: string }[];
  sellerCompany?: string;
  now?: Date;
}): Story {
  const real = i.people.filter((p) => !p.is_missing_role);
  if (!real.length) return { person: null, stage: null, scenarios: [], note: "Scenarios appear once Aberto has found people at this account." };

  const out = outOfStory(i.history);
  // Someone who handed the conversation on steps back, unless the person they pointed to is out too: then the story returns to them.
  const handedOn = new Set(i.history.filter((h) => !!h.to_id && !out.has(h.to_id)).map((h) => h.person_id));
  const inPlay = (p: Stakeholder) => !out.has(p.id) && !handedOn.has(p.id);
  const byPriority = [...real].sort((a, b) => b.priority - a.priority);
  const byId = (id: string | null | undefined) => real.find((p) => p.id === id);

  // Whoever is furthest along leads the story; then someone a contact pointed to; then who Aberto is working; then the likely champion.
  const engaged = real.filter((p) => inPlay(p) && rank(p.relationship_status) >= rank("replied")).sort((a, b) => rank(b.relationship_status) - rank(a.relationship_status) || b.updated_at.localeCompare(a.updated_at))[0];
  const referred = [...i.history].reverse().map((h) => byId(h.to_id)).find((p): p is Stakeholder => !!p && inPlay(p));
  const working = i.sequenced.map((n) => real.find((p) => norm(p.name) === norm(n))).find((p): p is Stakeholder => !!p && inPlay(p));
  const lead = engaged ?? referred ?? working ?? real.find((p) => inPlay(p) && p.role_hypothesis === "potential_champion") ?? byPriority.find(inPlay);
  if (!lead) {
    return { person: null, stage: null, scenarios: [], note: "Everyone Aberto found has left the story: they said no, asked to stop or moved on. Start a new mission to demo it again." };
  }

  const stage = stageOf(lead, i.history, i.meetings);

  // The people around the lead who are still in the story: nobody who said no or left is named again.
  const others = byPriority.filter((p) => p.id !== lead.id && !out.has(p.id));
  const withRole = (...roles: string[]) => others.find((p) => roles.includes(p.role_hypothesis)) ?? null;
  const boss = withRole("economic_buyer", "executive_sponsor");
  const tech = withRole("technical_evaluator");
  const peer = others.find((p) => i.sequenced.some((n) => norm(n) === norm(p.name))) ?? others.find((p) => ["business_user", "influencer", "potential_champion"].includes(p.role_hypothesis)) ?? others[0] ?? null;
  const L = lead.name;
  const about = ref(lead);
  const s = (x: Omit<Scenario, "about">): Scenario => ({ ...x, about });
  const backIn = day(new Date((i.now ?? new Date()).getTime() + 18 * 86_400_000));
  const leadership = boss ? boss.name : "their leadership";
  const P = (p: Stakeholder) => ({ name: p.name, type: "Person" as const });
  const deal = i.sellerCompany?.trim() ? { name: i.sellerCompany.trim(), type: "Company" as const } : { name: "Your product", type: "Topic" as const };
  const buying = i.sellerCompany?.trim() ? `buying ${i.sellerCompany.trim()}` : "the purchase";
  const fact = (from: Stakeholder, relation: DemoFact["relation"], to: DemoFact["to"], text: string, basis: DemoFact["basis"] = "known", confidence = 0.9, source?: string): DemoFact =>
    ({ from: P(from), relation, to, fact: text, basis, confidence, ...(source ? { source } : {}) });
  const budget = { name: DEMO_TOPICS.budget, type: "Topic" as const };
  const security = { name: DEMO_TOPICS.security, type: "Topic" as const };

  const byStage: Record<StoryStage, (Scenario | null)[]> = {
    first_touch: [
      s({ id: "meeting", tone: "good", kind: "reply", label: "Wants a meeting", next: true, advances: "replied", text: "Thanks for reaching out, the timing is good. We are looking at this for next quarter. Could you do 30 minutes on Thursday afternoon?" }),
      boss ? s({ id: "referral", tone: "good", kind: "reply", label: "Points to the owner", advances: "replied", refers_to: ref(boss), text: `I am not the right person for this. ${boss.name}, who I report to, holds the vendor budget for tools like this. Send me a short note I can forward and I will introduce you.`, graph: [fact(lead, "REPORTS_TO", P(boss), `${L} reports to ${boss.name}`), fact(boss, "OWNS", budget, `${boss.name} holds the vendor budget`)] }) : null,
      boss ? s({ id: "podcast", tone: "good", kind: "update", label: "Podcast mention", text: `On a podcast this week, ${boss.name} mentioned that ${L} reports to them${lead.title ? ` as ${lead.title}` : ""}.`, graph: [fact(lead, "REPORTS_TO", P(boss), `${L} reports to ${boss.name}`, "known", 0.85, "Demo: podcast")] }) : null,
      s({ id: "warm-intro", tone: "good", kind: "update", label: "Warm intro", text: `A former colleague of ${L} offered to introduce us by email this week.` }),
      s({ id: "not-now", tone: "tough", kind: "reply", label: "Not now", advances: "replied", text: "Thanks, but this is not a priority for us right now. We signed a 12-month contract with another vendor in the autumn. Try me again in the summer." }),
      s({ id: "stop", tone: "tough", kind: "reply", label: "Asked to stop", advances: "replied", text: "Please take me off your list." }),
      s({ id: "out-of-office", tone: "tough", kind: "update", label: "Out of office", text: `My email to ${L} got an auto-reply: out of the office until ${backIn}${peer ? `, and urgent requests go to ${peer.name}` : ""}.` }),
      s({ id: "bounced", tone: "tough", kind: "update", label: "Email bounced", text: `My email to ${L} bounced: the address no longer exists.` }),
    ],
    replied: [
      s({ id: "call-booked", tone: "good", kind: "update", label: "Call booked", next: true, marks: "booked", text: `${L} booked a 30-minute call for Thursday at 2pm${tech ? ` and asked to bring ${tech.name}, who would run any technical evaluation` : ""}.`, ...(tech ? { graph: [fact(lead, "INTRODUCED", P(tech), `${L} brought ${tech.name} into the conversation`)] } : {}) }),
      boss ? s({ id: "cc-manager", tone: "good", kind: "reply", label: "Copied their manager", text: `Copying ${boss.name}, my manager, who holds the vendor budget. Thursday works for both of us.`, graph: [fact(lead, "REPORTS_TO", P(boss), `${L} reports to ${boss.name}`), fact(lead, "INTRODUCED", P(boss), `${L} brought ${boss.name} into the conversation`), fact(boss, "OWNS", budget, `${boss.name} holds the vendor budget`)] }) : null,
      s({ id: "pricing-first", tone: "tough", kind: "reply", label: "Wants pricing first", text: "Before we set up a call, can you send pricing? Budget is tight this quarter and I do not want to waste your time." }),
      s({ id: "went-quiet", tone: "tough", kind: "update", label: "Went quiet", text: `${L} has not answered my last two emails since saying yes to a call.` }),
      s({ id: "pushed", tone: "tough", kind: "reply", label: "Pushed to next quarter", text: "Sorry, things changed on our side and this got pushed to next quarter. I will reach out when it is back on the table." }),
    ],
    booked: [
      s({ id: "call-went-well", tone: "good", kind: "update", label: "Call went well", next: true, advances: "meeting_held", text: `Had a 30-minute call with ${L} today. They liked the demo and want ${tech ? described(tech) : "someone from their engineering team"} to run a technical evaluation next week. Pricing has not come up yet.` }),
      s({ id: "no-show", tone: "tough", kind: "update", label: "No-show", text: `${L} did not show up to our call today and has not answered my email about rescheduling.` }),
      s({ id: "lukewarm", tone: "tough", kind: "update", label: "Lukewarm call", advances: "meeting_held", text: `Had the call with ${L}. They were polite but do not see this as a priority this quarter, and would not commit to a next step.` }),
    ],
    met: [
      s({ id: "champion", tone: "good", kind: "update", label: "Will champion it", next: true, advances: "confirmed_advocate", text: `${L} said they will push for this internally and take it to ${leadership} at next week's planning meeting.`, graph: [fact(lead, "CHAMPIONS", deal, `${L} will push for ${buying} internally`)] }),
      boss ? s({ id: "intro-buyer", tone: "good", kind: "update", label: "Intro to the buyer", text: `${L} introduced us to ${boss.name} by email and suggested a call next week.`, graph: [fact(lead, "INTRODUCED", P(boss), `${L} introduced the seller to ${boss.name}`)] }) : null,
      tech ? s({ id: "tech-eval", tone: "good", kind: "update", label: "Passed technical review", text: `${tech.name} finished the technical evaluation this week and signed off on it.` }) : null,
      s({ id: "security", tone: "tough", kind: "update", label: "Security review", text: `${L} says anything touching customer data needs a security review${tech ? `, which ${tech.name}'s team runs` : ""}, and it usually takes six to eight weeks.`, ...(tech ? { graph: [fact(tech, "OWNS", security, `${tech.name}'s team runs the security review`), fact(tech, "CAN_BLOCK", deal, `${tech.name}'s security review can hold up ${buying}`, "inferred", 0.6)] } : {}) }),
      tech ? s({ id: "build-it", tone: "tough", kind: "update", label: "Wants to build it", text: `On the call, ${tech.name} asked whether they could build this in-house in a sprint instead.`, graph: [fact(tech, "CAN_BLOCK", deal, `${tech.name} may push to build it in-house instead of ${buying}`, "inferred", 0.5)] }) : null,
      s({ id: "price-objection", tone: "tough", kind: "reply", label: "Too expensive", text: "We like it, but the price is well above what we budgeted. Is there any flexibility, or a smaller plan we could start on?" }),
      s({ id: "left", tone: "tough", kind: "update", label: "Left the company", graph_note: true, text: `${L} has left ${i.company}. Their LinkedIn shows a new role at another company as of this week.` }),
    ],
    champion: [
      s({ id: "buyer-yes", tone: "good", kind: "update", label: "Buyer said yes", next: true, marks: "yes", text: `${leadership === "their leadership" ? "Their leadership" : leadership} said yes in principle after ${L} made the case. Procurement has sent over their vendor forms.` }),
      boss ? s({ id: "buyer-call", tone: "good", kind: "update", label: "Buyer call set", text: `${L} set up a call with ${boss.name} for next Tuesday to go through pricing.` }) : null,
      s({ id: "competitor", tone: "tough", kind: "update", label: "Competitor in the deal", text: `${boss ? boss.name : L} wants to compare us against another vendor before deciding, which adds two to three weeks.` }),
      s({ id: "left", tone: "tough", kind: "update", label: "Champion left", graph_note: true, text: `${L} has left ${i.company}. Their LinkedIn shows a new role at another company as of this week.` }),
      s({ id: "budget-freeze", tone: "tough", kind: "update", label: "Budget freeze", text: `${i.company} announced a hiring freeze and a cut to software spend for next quarter.` }),
    ],
    yes: [
      s({ id: "signed", tone: "good", kind: "update", label: "Contract signed", next: true, marks: "signed", text: `${i.company} signed the contract today. ${L} wants to kick off next week.` }),
      s({ id: "redlines", tone: "tough", kind: "update", label: "Legal redlines", text: `${i.company}'s legal team sent back 14 redlines on our contract, including a cap on liability and a 60-day termination clause.` }),
      s({ id: "procurement-stalled", tone: "tough", kind: "update", label: "Procurement stalled", text: `Procurement at ${i.company} has not moved in two weeks. ${L} says it is stuck waiting on a finance sign-off.` }),
    ],
    signed: [],
  };

  const scenarios = byStage[stage].filter((x): x is Scenario => !!x);
  return {
    person: { id: lead.id, name: lead.name, title: lead.title },
    stage,
    scenarios,
    ...(stage === "signed" ? { note: `${i.company} signed. That is the whole story, from the first touch to a contract.` } : {}),
  };
}
