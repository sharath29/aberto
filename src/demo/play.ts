import { z } from "zod";
import type { Stakeholder } from "@/types";
import {
  DEMO_TOPICS,
  EFFECTS_AT,
  effectFields,
  outOfStory,
  PLAY_EFFECTS,
  stageOf,
  type DemoFact,
  type PlayEffect,
  type Scenario,
  type StagedScenario,
  type StoryStage,
} from "./scenarios";

/**
 * Scenarios written by the model from where Aberto's play actually is: the calls on it, the sequences running, what is waiting
 * on the seller and what has happened so far. The model only writes the words and picks from a fixed list of effects; the code
 * checks every name, effect and fact against the mission and drops anything that does not fit, so a scenario can never move
 * someone to a stage they cannot reach, name someone Aberto did not find or add clutter to the graph.
 */

export interface PlayContext {
  company: string;
  today: string;
  seller: { name: string; company: string; sells: string };
  /** The person the story follows. */
  lead: { name: string; stage: StoryStage };
  people: { name: string; title: string | null; role: string; status: string; stage: StoryStage; out: boolean }[];
  /** What is still to happen on the play, soonest first. */
  play: { when: string | null; who: "Aberto" | "the seller"; kind: string; title: string; person: string | null; condition: string | null }[];
  /** What Aberto is waiting on the seller for. */
  waiting: string[];
  /** What has happened lately, oldest first. */
  recent: { when: string; what: string }[];
  brief: { headline: string; buying: string | null; unsure: string | null } | null;
}

const FACT_RELATIONS = ["REPORTS_TO", "OWNS", "INTRODUCED", "CHAMPIONS", "CAN_BLOCK"] as const;

export const PlaySuggestionsSchema = z.object({
  scenarios: z
    .array(
      z.object({
        about: z.string().describe("The exact name of the person it happens to, copied from the people list."),
        kind: z.enum(["reply", "update"]).describe("reply: their own reply, in their voice. update: the seller telling Aberto what happened, in the seller's voice."),
        tone: z.enum(["good", "tough"]).describe("good: the account is moving. tough: something a rep would rather not hear."),
        label: z.string().describe("Two to four words, sentence case, for a button. Start with the person's first name when it is not the person the story follows."),
        text: z.string().describe("One to three plain sentences, as a busy person would write them."),
        effect: z.enum(PLAY_EFFECTS).describe("What it does to the person. Only one of the effects listed for them."),
        hands_to: z.string().nullable().describe("For handed_off only: the exact name of the person they pointed to, from the people list. Otherwise null."),
        step: z.string().nullable().describe("The title of the step of the play this reacts to, copied exactly, or null if none."),
        happy_path: z.boolean().describe("True for exactly one good scenario: the most natural next step forward."),
        facts: z
          .array(
            z.object({
              from: z.string().describe("A person's exact name."),
              relation: z.enum(FACT_RELATIONS),
              to: z.string().describe("A person's exact name, the seller's company, or one of the two topics."),
              fact: z.string().describe("The fact in one short sentence."),
              guess: z.boolean().describe("True if the text only suggests it rather than says it."),
            }),
          )
          .describe("Org facts the text states plainly: at most two, often none."),
      }),
    )
    .describe("Five or six scenarios: two or three good, two or three tough."),
});
export type PlaySuggestions = z.infer<typeof PlaySuggestionsSchema>;

const EFFECT_MEANING: Record<PlayEffect, string> = {
  none: "nothing changes for them",
  replied: "they answered for the first time",
  booked: "a call with them is now booked",
  met: "the call or meeting with them took place",
  champion: "they will push for the deal internally",
  yes: "the buyer said yes after they made the case",
  signed: "the contract is signed",
  handed_off: "they pointed the seller to someone else (set hands_to)",
  out: "they are out of the story: not interested, asked to stop, unreachable",
  left: "they left the company",
};

export function buildPlayPrompt(c: PlayContext): string {
  const people = c.people
    .filter((p) => !p.out)
    .map((p) => `- ${p.name}${p.title ? `, ${p.title}` : ""} (likely ${p.role.replace(/_/g, " ")}; ${p.status.replace(/_/g, " ")}). Effects allowed: ${EFFECTS_AT[p.stage].join(", ")}`)
    .join("\n");
  const play = c.play.length
    ? c.play.map((s) => `- ${s.when ?? "no date"} · ${s.who} · ${s.kind}: "${s.title}"${s.person ? ` (${s.person})` : ""}${s.condition ? `, only if ${s.condition}` : ""}`).join("\n")
    : "- Nothing scheduled.";
  return `You write demo scenarios for Aberto, an agent that works one account for a B2B seller: it finds the people, runs outreach and plans the steps to a deal. The seller is demoing it and wants to click what could realistically happen next, given exactly where the play is today. Each scenario must react to something specific below: a call on the play, a sequence that is running, a question waiting on the seller, or the latest reply.

Today is ${c.today}. The account is ${c.company}. The seller is ${c.seller.name || "the seller"}${c.seller.company ? ` from ${c.seller.company}` : ""}${c.seller.sells ? `, who sells: ${c.seller.sells}` : ""}.

The story follows ${c.lead.name}, who is at the "${c.lead.stage.replace(/_/g, " ")}" stage.

People still in the story:
${people}

What the effects mean:
${PLAY_EFFECTS.map((e) => `- ${e}: ${EFFECT_MEANING[e]}`).join("\n")}

The play, soonest first:
${play}

Waiting on the seller:
${c.waiting.length ? c.waiting.map((w) => `- ${w}`).join("\n") : "- Nothing."}

What happened lately, oldest first:
${c.recent.length ? c.recent.map((r) => `- ${r.when}: ${r.what}`).join("\n") : "- Nothing yet."}
${c.brief ? `\nAberto's brief: ${c.brief.headline}${c.brief.buying ? `\nHow buying likely works: ${c.brief.buying}` : ""}${c.brief.unsure ? `\nWhat Aberto is least sure about: ${c.brief.unsure}` : ""}\n` : ""}
Write five or six scenarios: two or three good, two or three tough, the kind a rep really meets at this point. Most should be about ${c.lead.name}; at most two may be about others on the play. Exactly one good scenario has happy_path true: the most natural step forward for ${c.lead.name}${NEXT_EFFECT[c.lead.stage] ? `, which moves them on, so its effect is ${NEXT_EFFECT[c.lead.stage]}${c.lead.stage === "first_touch" ? " or booked" : ""}` : ""}.

Rules:
- Only name people from the list above, by their exact names. Never invent a person, company, price or email address.
- A reply is in that person's voice, plain and short, as a real email reply. An update is the seller reporting what happened, in the first person.
- Use only an effect allowed for that person. If the scenario does not change where they stand, use none.
- When a step on the play has a date, use it: a call on a holiday may move, a sequence step may land.
- Facts: add one only when the text states it plainly, about the people listed. REPORTS_TO and INTRODUCED go from a person to a person; OWNS goes from a person to "${DEMO_TOPICS.budget}" or "${DEMO_TOPICS.security}"; CHAMPIONS and CAN_BLOCK go from a person to "${c.seller.company || "Your product"}". Most scenarios have none.`;
}

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
const FORWARD: PlayEffect[] = ["booked", "met", "champion", "yes", "signed", "replied"];
/** The effect that takes someone at each stage to the next one: what the happy path does. */
export const NEXT_EFFECT: Record<StoryStage, PlayEffect | null> = { first_touch: "replied", replied: "booked", booked: "met", met: "champion", champion: "yes", yes: "signed", signed: null };

/**
 * Turns what the model wrote into scenarios the demo can stage, keeping only what fits the mission as it stands. Returns null
 * when too little survives to be worth showing, so the scripted scenarios stay.
 */
export function shapePlayScenarios(
  raw: unknown,
  i: { people: Stakeholder[]; history: StagedScenario[]; meetings: { person: string | null; title: string }[]; stepTitles: string[]; sellerCompany: string; idPrefix: string },
): Scenario[] | null {
  const parsed = PlaySuggestionsSchema.safeParse(raw);
  if (!parsed.success) return null;
  const real = i.people.filter((p) => !p.is_missing_role);
  const out = outOfStory(i.history);
  const find = (name: string | null) => (name ? real.find((p) => norm(p.name) === norm(name) && !out.has(p.id)) : undefined);
  const deal = i.sellerCompany.trim() ? { name: i.sellerCompany.trim(), type: "Company" as const } : { name: "Your product", type: "Topic" as const };
  const topics = Object.values(DEMO_TOPICS);
  const mentions = (text: string, p: Stakeholder) => norm(text).includes(norm(p.name)) || ` ${norm(text)} `.includes(` ${norm(p.name).split(" ")[0]} `);

  const kept: (Scenario & { happy: boolean })[] = [];
  for (const s of parsed.data.scenarios) {
    const person = find(s.about);
    const label = s.label.trim().replace(/[.]+$/, "");
    const text = s.text.trim();
    if (!person || !label || label.length > 40 || !text || text.length > 700) continue;
    if (!EFFECTS_AT[stageOf(person, i.history, i.meetings)].includes(s.effect)) continue;
    const handsTo = s.effect === "handed_off" ? find(s.hands_to) : undefined;
    if (s.effect === "handed_off" && (!handsTo || handsTo.id === person.id)) continue;
    if (kept.some((k) => norm(k.label) === norm(label))) continue;

    const facts: DemoFact[] = [];
    for (const f of s.facts.slice(0, 2)) {
      const from = find(f.from);
      if (!from || !(mentions(text, from) || (s.kind === "reply" && from.id === person.id))) continue;
      let to: DemoFact["to"] | null = null;
      if (f.relation === "REPORTS_TO" || f.relation === "INTRODUCED") {
        const p = find(f.to);
        if (p && p.id !== from.id && (mentions(text, p) || (s.kind === "reply" && p.id === person.id))) to = { name: p.name, type: "Person" };
      } else if (f.relation === "OWNS") {
        const t = topics.find((x) => norm(x) === norm(f.to));
        if (t) to = { name: t, type: "Topic" };
      } else if (norm(f.to) === norm(deal.name)) {
        to = deal;
      }
      if (!to || !f.fact.trim() || f.fact.length > 160) continue;
      if (facts.some((x) => x.relation === f.relation && x.from.name === from.name && x.to.name === to.name)) continue;
      facts.push({ from: { name: from.name, type: "Person" }, relation: f.relation, to, fact: f.fact.trim().replace(/[.]+$/, ""), basis: f.guess ? "inferred" : "known", confidence: f.guess ? 0.5 : 0.85 });
    }

    const step = s.step ? i.stepTitles.find((t) => norm(t) === norm(s.step!)) ?? null : null;
    kept.push({
      id: `${i.idPrefix}-${kept.length + 1}`,
      tone: s.tone,
      kind: s.kind,
      label,
      text,
      about: { id: person.id, name: person.name },
      ...effectFields(s.effect),
      ...(handsTo ? { refers_to: { id: handsTo.id, name: handsTo.name } } : {}),
      ...(facts.length ? { graph: facts } : {}),
      from_play: { effect: s.effect, step },
      happy: s.happy_path && s.tone === "good",
    });
    if (kept.length === 6) break;
  }
  if (kept.length < 3 || !kept.some((k) => k.tone === "good")) return null;

  // One step on the happy path, and it must move someone on: the model's choice if it does, else the first good one that does.
  const forward = (k: (typeof kept)[number]) => k.tone === "good" && FORWARD.includes(k.from_play!.effect);
  const next = kept.find((k) => k.happy && forward(k)) ?? kept.find(forward) ?? kept.find((k) => k.happy) ?? kept.find((k) => k.tone === "good")!;
  return kept.map(({ happy: _happy, ...k }) => (k.id === next.id ? { ...k, next: true } : k)).sort((a, b) => Number(!!b.next) - Number(!!a.next));
}
