import { createHash } from "node:crypto";
import { ChatAnthropic } from "@langchain/anthropic";
import { eventJob, queueJobs, type PlannedJob } from "@/graph/feed";
import { env } from "@/lib/env";
import { pendingInterrupts } from "@/lib/snapshot";
import { getDb } from "@/store/db";
import { appendEvent, listRecentHistory } from "@/store/events";
import { getMission } from "@/store/missions";
import { listStakeholders } from "@/store/people";
import { advanceRelationship } from "@/store/relationship";
import { profileForMission } from "@/store/seller";
import { getBrief, listSteps } from "@/store/steps";
import { listHumanTasks } from "@/store/work";
import type { LokiEvent } from "@/types";
import { buildPlayPrompt, PlaySuggestionsSchema, shapePlayScenarios, type PlayContext } from "./play";
import { buildStory, EFFECTS_AT, outOfStory, stageOf, type Scenario, type StagedScenario, type Story } from "./scenarios";

/** The scenarios the seller has staged on this mission so far, oldest first. */
function stagedSoFar(missionId: string): StagedScenario[] {
  const rows = getDb()
    .prepare("SELECT payload FROM event WHERE mission_id=? AND type IN ('signal.demo','reply.demo') AND json_extract(payload,'$.scenario') IS NOT NULL ORDER BY seq")
    .all(missionId) as { payload: string }[];
  return rows.map((r) => {
    const p = JSON.parse(r.payload) as Record<string, unknown>;
    const marks = p.marks === "booked" || p.marks === "yes" || p.marks === "signed" ? p.marks : undefined;
    return { scenario: String(p.scenario), person_id: String(p.person_id ?? ""), to_id: typeof p.to_id === "string" ? p.to_id : null, ends: p.ends === true, ...(marks ? { marks } : {}) };
  });
}

/** What the story is built from: the people, what has been staged, and the play as it stands. */
function storyInputs(missionId: string) {
  const live = listSteps(missionId)
    .filter((s) => s.state === "scheduled" || s.state === "proposed" || s.state === "paused")
    .sort((a, b) => (a.at ?? "9").localeCompare(b.at ?? "9"));
  return {
    live,
    people: listStakeholders(missionId),
    history: stagedSoFar(missionId),
    // Who Aberto is working now, soonest first: their sequences are still live.
    sequenced: live.filter((s) => s.kind === "outreach" && !!s.person).map((s) => s.person!),
    meetings: live.filter((s) => s.kind === "meeting").map((s) => ({ person: s.person, title: s.title })),
    sellerCompany: profileForMission(missionId).seller_company ?? "",
  };
}

/** Where the demo story stands on this mission, and the scripted scenarios for what can happen next. */
export function loadStory(missionId: string, company: string): Story {
  const i = storyInputs(missionId);
  return buildStory({ company, people: i.people, sequenced: i.sequenced, meetings: i.meetings, history: i.history, sellerCompany: i.sellerCompany });
}

// ---- Scenarios written from the play ----

const dateLabel = (iso: string) => new Date(iso).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

/** What the model reads: only what is already stored for the mission, and nothing it would need to look up. */
export function playContext(missionId: string, company: string, story: Story, now = new Date()): PlayContext | null {
  if (!story.person || !story.stage) return null;
  const i = storyInputs(missionId);
  const profile = profileForMission(missionId);
  const out = outOfStory(i.history);
  const real = i.people.filter((p) => !p.is_missing_role);
  const said = (e: LokiEvent): string => {
    const p = e.payload as Record<string, unknown>;
    const t = (k: string) => (typeof p[k] === "string" ? (p[k] as string) : "");
    if (e.type.startsWith("reply")) return `${t("from") || "Someone"} replied: ${t("text")}`;
    if (e.type.startsWith("signal")) return t("summary") || t("text");
    if (e.type === "seller.message") return `The seller told Aberto: ${t("text")}`;
    return [t("title"), t("detail")].filter(Boolean).join(": ");
  };
  const brief = getBrief(missionId);
  const section = (label: string) => brief?.sections.find((x) => x.label.toLowerCase().startsWith(label))?.text ?? null;
  return {
    company,
    today: now.toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }),
    seller: { name: profile.seller_name ?? "", company: profile.seller_company ?? "", sells: clip(profile.products_text.trim(), 400) },
    lead: { name: story.person.name, stage: story.stage },
    people: real.map((p) => ({ name: p.name, title: p.title, role: p.role_hypothesis, status: p.relationship_status, stage: stageOf(p, i.history, i.meetings), out: out.has(p.id) })),
    play: i.live
      .filter((s) => !s.parent_id)
      .slice(0, 10)
      .map((s) => ({ when: s.at ? dateLabel(s.at) : null, who: s.owner === "seller" ? ("the seller" as const) : ("Aberto" as const), kind: s.state === "proposed" ? `${s.kind}, proposed` : s.kind, title: s.title, person: s.person, condition: s.condition })),
    waiting: [
      ...pendingInterrupts(missionId).map((p) => (typeof p.summary === "string" ? `Approve: ${p.summary}` : typeof p.text === "string" ? `Answer: ${clip(p.text, 160)}` : "")),
      ...listHumanTasks(missionId).filter((t) => t.status === "open").map((t) => `Task: ${t.action}`),
    ].filter(Boolean).slice(0, 5),
    recent: listRecentHistory(missionId, 8).map((e) => ({ when: dateLabel(e.created_at), what: clip(said(e), 300) })).filter((r) => r.what),
    brief: brief ? { headline: brief.headline, buying: section("how buying") && clip(section("how buying")!, 400), unsure: section("least sure") && clip(section("least sure")!, 400) } : null,
  };
}

export type PlayInvoke = (prompt: string) => Promise<unknown>;
// Native structured output: newer models refuse the forced tool call that function calling relies on.
const defaultInvoke: PlayInvoke = (prompt) =>
  new ChatAnthropic({ model: env.demoModel, maxTokens: 4096, maxRetries: 1, clientOptions: { timeout: 60_000 } }).withStructuredOutput(PlaySuggestionsSchema, { method: "jsonSchema" }).invoke(prompt);
let invokeForTests: PlayInvoke | null = null;
export function setPlayInvokeForTests(f: PlayInvoke | null): void {
  invokeForTests = f;
}

const g = globalThis as unknown as { __lokiDemoPlay?: Map<string, Promise<Scenario[] | null>> };
const inflight = (g.__lokiDemoPlay ??= new Map());

function cachedPlay(missionId: string): { fingerprint: string; scenarios: Scenario[] } | null {
  const r = getDb().prepare("SELECT fingerprint, scenarios FROM demo_suggestion WHERE mission_id=?").get(missionId) as { fingerprint: string; scenarios: string } | undefined;
  return r ? { fingerprint: r.fingerprint, scenarios: JSON.parse(r.scenarios) as Scenario[] } : null;
}

async function writePlayScenarios(missionId: string, ctx: PlayContext, fingerprint: string): Promise<Scenario[] | null> {
  let raw: unknown;
  try {
    raw = await (invokeForTests ?? defaultInvoke)(buildPlayPrompt(ctx));
  } catch (e) {
    // Not kept: the next open tries again.
    console.error("could not write demo scenarios from the play", e);
    return null;
  }
  const i = storyInputs(missionId);
  const scenarios = shapePlayScenarios(raw, { people: i.people, history: i.history, meetings: i.meetings, stepTitles: i.live.map((s) => s.title), sellerCompany: i.sellerCompany, idPrefix: `play-${fingerprint.slice(0, 6)}` });
  // Kept even when nothing usable came back, so the same play does not cost another call: the script stands in until it changes.
  if (getMission(missionId)) {
    getDb()
      .prepare("INSERT INTO demo_suggestion (mission_id,fingerprint,scenarios,created_at) VALUES (?,?,?,?) ON CONFLICT(mission_id) DO UPDATE SET fingerprint=excluded.fingerprint, scenarios=excluded.scenarios, created_at=excluded.created_at")
      .run(missionId, fingerprint, JSON.stringify(scenarios ?? []), new Date().toISOString());
  }
  return scenarios;
}

/**
 * The story with scenarios written from Aberto's play. The model runs once each time the play, the people or what has happened
 * changes; until then the same scenarios come back. "script" means the scripted ones stand in: nothing to write about, or the
 * model could not be reached.
 */
export async function loadPlayStory(missionId: string, company: string, now = new Date()): Promise<{ story: Story; status: "play" | "script" }> {
  const story = loadStory(missionId, company);
  const ctx = playContext(missionId, company, story, now);
  if (!ctx || story.stage === "signed") return { story, status: "script" };
  // The exact words the model would read: a change to the play, the people, what happened or the prompt itself writes them afresh.
  const fingerprint = createHash("sha256").update(`${env.demoModel}\n${buildPlayPrompt(ctx)}`).digest("hex").slice(0, 16);
  const hit = cachedPlay(missionId);
  let scenarios: Scenario[] | null;
  if (hit?.fingerprint === fingerprint) scenarios = hit.scenarios;
  else {
    const key = `${missionId}:${fingerprint}`;
    let pending = inflight.get(key);
    if (!pending) {
      pending = writePlayScenarios(missionId, ctx, fingerprint).finally(() => inflight.delete(key));
      inflight.set(key, pending);
    }
    scenarios = await pending;
  }
  return scenarios?.length ? { story: { ...story, scenarios, from_play: true }, status: "play" } : { story, status: "script" };
}

/** A scenario written from the play, if it still fits: the person is still in the story and can still go where it takes them. */
function playScenario(missionId: string, id: string): Scenario | null {
  const sc = cachedPlay(missionId)?.scenarios.find((x) => x.id === id);
  if (!sc?.from_play) return null;
  const i = storyInputs(missionId);
  const out = outOfStory(i.history);
  const person = i.people.find((p) => p.id === sc.about.id);
  if (!person || out.has(person.id) || (sc.refers_to && out.has(sc.refers_to.id))) return null;
  return EFFECTS_AT[stageOf(person, i.history, i.meetings)].includes(sc.from_play.effect) ? sc : null;
}

const norm = (s: string) => s.toLowerCase().replace(/\s+/g, " ").trim();

/**
 * What a staged scenario adds to the account's graph. Its facts go in exactly as written, without the model, each one once per
 * mission however often it is staged; a change only the graph's reading can record goes in as the seller's note. Facts are
 * only sent for the scenario's own words: once the seller edits them, the facts may no longer be what the text says.
 */
export function scenarioGraphJobs(sc: Scenario, event: Pick<LokiEvent, "seq" | "created_at">, text: string): PlannedJob[] {
  if (text !== sc.text) return [];
  const said = sc.kind === "reply" ? `Demo: ${sc.about.name.split(" ")[0]}'s reply` : "Demo: seller's report";
  const facts: PlannedJob[] = (sc.graph ?? []).map((f) => ({
    kind: "fact" as const,
    dedupeKey: `demo-fact:${f.relation}:${norm(f.from.name)}:${norm(f.to.name)}`,
    payload: { source: f.from, target: f.to, relation: f.relation, fact: f.fact, basis: f.basis, confidence: f.confidence, source_text: f.source ?? said, valid_at: event.created_at },
  }));
  const note = sc.graph_note ? eventJob({ seq: event.seq, type: "seller.message", payload: { text }, created_at: event.created_at }) : null;
  return note ? [...facts, note] : facts;
}

export type StageResult = { ok: true; event: LokiEvent; story: Story } | { ok: false; error: "stale" | "too_long" };

/**
 * Stages one scenario from the story as it stands now, in the seller's words if they edited it. A reply is the person's reply;
 * an update is the seller's report. Either way it is marked DEMO, and the person moves on where the scenario says they do.
 */
export function stageScenario(missionId: string, company: string, scenarioId: string, edited?: string): StageResult {
  const sc = loadStory(missionId, company).scenarios.find((x) => x.id === scenarioId) ?? playScenario(missionId, scenarioId);
  if (!sc) return { ok: false, error: "stale" };
  const text = edited?.trim() || sc.text;
  if (text.length > 1000) return { ok: false, error: "too_long" };
  const story = { scenario: sc.id, person_id: sc.about.id, ...(sc.refers_to ? { to_id: sc.refers_to.id } : {}), ...(sc.ends ? { ends: true } : {}), ...(sc.marks ? { marks: sc.marks } : {}), label: "DEMO" as const };
  let event: LokiEvent;
  if (sc.kind === "reply") {
    advanceRelationship(sc.about.id, "replied", missionId);
    event = appendEvent(missionId, "reply.demo", { from: sc.about.name, text, ...story }, { isDemo: true });
  } else {
    event = appendEvent(missionId, "signal.demo", { summary: text, source: "Reported by the seller", observed_at: new Date().toISOString(), ...story }, { isDemo: true });
  }
  if (sc.advances) advanceRelationship(sc.about.id, sc.advances, missionId);
  try {
    queueJobs(missionId, scenarioGraphJobs(sc, event, text));
  } catch (e) {
    console.error("could not feed the graph", e);
  }
  return { ok: true, event, story: loadStory(missionId, company) };
}
