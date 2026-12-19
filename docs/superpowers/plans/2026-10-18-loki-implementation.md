# Loki Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans (native, inline) to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build Loki, a demo-grade agent that takes a seller's plain-text playbook plus a target company, researches buying roles, acts or hands off under enforced approval rules, and keeps working through a heartbeat, with a distinctive animated UI.

**Architecture:** One Next.js (App Router, TypeScript) app. Route handlers are the backend. A deepagents agent (LangGraph) runs one thread per mission with a SQLite checkpointer. Side-effecting tools enforce policy in code and pause with `interrupt()`. Every domain event is saved to SQLite and streamed over SSE. A `setInterval` heartbeat, started once from `instrumentation.ts`, resumes the same thread only when something changed.

**Tech Stack:** Next.js 16, React 19, TypeScript 5.9, Tailwind v4, `motion`, Radix, Phosphor Light icons, Geist + Instrument Serif, `deepagents` 1.15.1, `@langchain/anthropic`, `@langchain/langgraph`, `@langchain/langgraph-checkpoint-sqlite`, `better-sqlite3` (^12.10, same major as the checkpointer), Zod 4, Vitest, tsx.

**Spec:** `docs/superpowers/specs/2026-10-18-loki-account-relationship-agent-design.md`

## Deviations from the spec (found while researching; Task 0 updates the spec)

| Spec said | Plan does | Why |
|---|---|---|
| Built-in planning tool feeds the plan strip | Own `set_plan` tool writes a `plan` row | In deepagents 1.15.1 the todo middleware is opt-in; our own tool gives exact before/after snapshots |
| `node-cron` | `setInterval` | No named failure it solves; seconds-level interval is easier for demos |
| FullEnrich for work emails | Dropped | No real prospect is ever emailed |
| `send_message` goes to the prospect | Transport always redirects to `LOKI_TEST_INBOX`, subject tagged `[Loki test → Name]` | Safety: a demo must never email real people |
| `POST /api/tasks/[id]/resolve` covers approvals | Two routes: `/api/missions/[id]/resolve` (approvals + scope questions) and `/api/tasks/[id]/resolve` (human tasks) | Approvals are LangGraph interrupts, not tasks |
| Relationship status set by agent | Agent can only set `identified`. Code sets `contacted` (send executed) and `replied` (reply event). The seller sets `meeting_held` / `confirmed_advocate` in the UI | Honesty rule: status moves one step per real event |

## Global Constraints

- Node 22, one TypeScript codebase, one Next.js app. No second server or second language.
- Run the demo with `next build && next start`. Never rely on `next dev` for the heartbeat.
- Keys live only in the gitignored `.env`. Never print or commit them. Provider calls cost real credits: keep result counts small.
- Model for the agent: `claude-sonnet-5-5` (override with `LOKI_MODEL`). Model for rule extraction: `claude-haiku-5-5`.
- Relationship status order: `identified`, `contacted`, `replied`, `meeting_held`, `confirmed_advocate`.
- Action status values: `planned`, `drafted`, `awaiting_approval`, `approved`, `executed`, `failed`.
- Anything staged carries `is_demo = true` and a DEMO badge in the UI, and the agent prompt says so.
- Nothing is labeled "sent" unless Nylas returned success. Unavailable tools return `status: "unavailable"`.
- Palette: ink `#0E1226`, dusk `#1A2040`, hypothesis `#8EA2FF`, confirmed `#5BE3B0`, signal `#FFB347`, blocker `#FF7A7A`. Fonts: Instrument Serif (a few big moments), Geist (interface). Icons: Phosphor Light.
- Motion: only `transform` and `opacity`. Easing `cubic-bezier(0.32, 0.72, 0, 1)` or springs. No looping or pulsing decoration. Every motion is tied to a real event. Reduced motion handled in the same code as each animation.
- UI copy: plain, active voice, sentence case. No all-caps eyebrows, no gradient-wash cards, no middle-dot meta strings.
- Commit messages end with `Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>`.

## Review Focus

Spec-implied cases no happy-path test covers, most likely first. Each is pinned by a test in the task named in brackets.

1. Empty or whitespace playbook, or a blank company name, must be refused with a clear message and never start a run. [Task 8, Task 11]
2. A heartbeat tick that overlaps a running mission, or two ticks at once, must not start two runs for one mission. [Task 7]
3. SSE reconnect with `Last-Event-ID` must replay only newer events, with no duplicates and no gaps. [Task 2, Task 8]
4. A pending approval must still be resolvable after the server restarts (checkpointer persists). [Task 1 spike, Task 6]
5. A provider failure (Crustdata 4xx, Exa 402, timeout) must come back to the agent as a failed tool result, show honestly in the feed, and never produce a "sent" or "found" claim. [Task 3, Task 5]

---

## File Structure

```
loki/
  package.json, tsconfig.json, next.config.ts, postcss.config.mjs, vitest.config.ts
  .env (gitignored), .env.example
  instrumentation.ts                    starts heartbeat once
  app/
    layout.tsx, globals.css             fonts, tokens, background
    page.tsx                            Start (who to break into)
    playbook/page.tsx                   Playbook page
    missions/[id]/page.tsx              Mission room
    api/profile/route.ts
    api/missions/route.ts
    api/missions/[id]/route.ts
    api/missions/[id]/messages/route.ts
    api/missions/[id]/events/route.ts   SSE
    api/missions/[id]/resolve/route.ts
    api/missions/[id]/wake/route.ts
    api/tasks/[id]/resolve/route.ts
    api/stakeholders/[id]/route.ts
    api/heartbeat/tick/route.ts
    api/demo/signal/[missionId]/route.ts
    api/demo/reply/[missionId]/route.ts
    api/demo/reset/route.ts
  src/types.ts                          shared domain types
  src/lib/env.ts
  src/lib/mission-state.ts              client reducer (applyEvent)
  src/lib/constellation-layout.ts       pure layout
  src/store/db.ts                       connection + schema
  src/store/events.ts                   append, list, subscribe
  src/store/missions.ts                 missions + plans
  src/store/people.ts                   stakeholders
  src/store/work.ts                     actions + human tasks
  src/store/seller.ts                   profile + memory
  src/providers/crustdata.ts, exa.ts, nylas.ts
  src/agent/policy.ts, rules.ts, prompt.ts, tools.ts, agent.ts, runner.ts
  src/heartbeat/tick.ts, start.ts
  src/demo/fixtures.ts
  src/components/...                    UI
  tests/...                             Vitest
  scripts/spike.ts, scripts/live-check.ts
  .claude/skills/                       three design skills
```

---

### Task 0: Scaffold, dependencies, design skills, spec fixes

**Files:**
- Create: `package.json`, `tsconfig.json`, `next.config.ts`, `postcss.config.mjs`, `vitest.config.ts`, `.env.example`, `app/layout.tsx`, `app/globals.css`, `app/page.tsx` (placeholder removed in Task 11), `.claude/skills/*`
- Modify: `.env` (append `LOKI_TEST_INBOX=`), the spec file (deviation table)

**Interfaces:**
- Produces: working `npm run dev|build|start|test`, path alias `@/*` → `src/*`.

- [ ] **Step 1: Write `package.json`**

```json
{
  "name": "loki",
  "private": true,
  "version": "0.1.0",
  "type": "module",
  "scripts": {
    "dev": "next dev",
    "build": "next build",
    "start": "next start",
    "test": "vitest run",
    "spike": "tsx scripts/spike.ts",
    "live-check": "tsx scripts/live-check.ts",
    "typecheck": "tsc --noEmit"
  },
  "dependencies": {
    "@langchain/anthropic": "^1.5.12",
    "@langchain/core": "^1.2.18",
    "@langchain/langgraph": "^1.5.1",
    "@langchain/langgraph-checkpoint-sqlite": "^1.1.0",
    "@phosphor-icons/react": "^2.1.10",
    "@radix-ui/react-dialog": "^1.3.1",
    "@radix-ui/react-tooltip": "^1.4.1",
    "better-sqlite3": "^12.10.0",
    "clsx": "^2.1.1",
    "deepagents": "1.15.1",
    "geist": "^1.8.1",
    "motion": "^14.3.0",
    "next": "16.4.2",
    "react": "19.3.1",
    "react-dom": "19.3.1",
    "zod": "^4.3.6"
  },
  "devDependencies": {
    "@tailwindcss/postcss": "^4.3.3",
    "@types/better-sqlite3": "^7.6.13",
    "@types/node": "^22.10.0",
    "@types/react": "^19",
    "@types/react-dom": "^19",
    "tailwindcss": "^4.3.3",
    "tsx": "^4.21.0",
    "typescript": "^5.9.0",
    "vitest": "^5.0.5"
  }
}
```

- [ ] **Step 2: Write config files**

`tsconfig.json`:
```json
{
  "compilerOptions": {
    "target": "ES2022",
    "lib": ["dom", "dom.iterable", "esnext"],
    "allowJs": false,
    "skipLibCheck": true,
    "strict": true,
    "noEmit": true,
    "esModuleInterop": true,
    "module": "esnext",
    "moduleResolution": "bundler",
    "resolveJsonModule": true,
    "isolatedModules": true,
    "jsx": "react-jsx",
    "incremental": true,
    "plugins": [{ "name": "next" }],
    "paths": { "@/*": ["./src/*"] }
  },
  "include": ["next-env.d.ts", "**/*.ts", "**/*.tsx", ".next/types/**/*.ts"],
  "exclude": ["node_modules"]
}
```

`next.config.ts`:
```ts
import type { NextConfig } from "next";

const config: NextConfig = {
  serverExternalPackages: [
    "better-sqlite3",
    "@langchain/langgraph-checkpoint-sqlite",
    "deepagents",
    "@langchain/anthropic",
    "@langchain/langgraph",
    "@langchain/core",
  ],
};
export default config;
```

`postcss.config.mjs`:
```js
export default { plugins: { "@tailwindcss/postcss": {} } };
```

`vitest.config.ts`:
```ts
import { defineConfig } from "vitest/config";
import path from "node:path";

export default defineConfig({
  resolve: { alias: { "@": path.resolve(__dirname, "src") } },
  test: { environment: "node", include: ["tests/**/*.test.ts"], testTimeout: 20000 },
});
```

`.env.example` (names only):
```
ANTHROPIC_API_KEY=
EXA_API_KEY=
CRUSTDATA_API_KEY=
CRUSTDATA_BASE_URL=https://api.crustdata.com
NYLAS_API_KEY=
NYLAS_API_URI=https://api.us.nylas.com
NYLAS_GRANT_ID=
LOKI_TEST_INBOX=
LOKI_MODEL=claude-sonnet-5-5
LOKI_HEARTBEAT_SECONDS=20
LOKI_LIVE_SIGNALS=0
LOKI_DB_PATH=data/loki.db
```

- [ ] **Step 3: Minimal `app/layout.tsx`, `app/globals.css`, `app/page.tsx`**

```tsx
// app/layout.tsx
import type { Metadata } from "next";
import { GeistSans } from "geist/font/sans";
import { Instrument_Serif } from "next/font/google";
import "./globals.css";

const serif = Instrument_Serif({ subsets: ["latin"], weight: "400", style: ["normal", "italic"], variable: "--font-serif" });

export const metadata: Metadata = { title: "Loki", description: "An agent that keeps working your account." };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${GeistSans.variable} ${serif.variable}`}>
      <body>{children}</body>
    </html>
  );
}
```
```css
/* app/globals.css */
@import "tailwindcss";
:root { --ink:#0E1226; --dusk:#1A2040; }
body { background: var(--ink); color: #E8EBFA; font-family: var(--font-geist-sans), system-ui, sans-serif; }
```
```tsx
// app/page.tsx
export default function Home() { return <main className="p-10">Loki</main>; }
```

- [ ] **Step 4: Install and verify**

Run: `npm install 2>&1 | tail -5` from the project folder
Expected: installs without ERESOLVE failure. If a peer conflict appears, add `--legacy-peer-deps` and record it in `docs/superpowers/pitfalls.md`.

Run: `npx tsc --noEmit && npx next build 2>&1 | tail -8`
Expected: build succeeds.

- [ ] **Step 5: Install the three design skills (read already; third-party text, copied as files only)**

```bash
S=<folder the skills were downloaded to>
mkdir -p .claude/skills/frontend-design .claude/skills/high-end-visual-design .claude/skills/design-motion-principles/references
cp $S/anthropic/frontend-design.md .claude/skills/frontend-design/SKILL.md
cp $S/taste/soft-skill.md .claude/skills/high-end-visual-design/SKILL.md
cp $S/motion/SKILL.md .claude/skills/design-motion-principles/SKILL.md
cp $S/motion/{motion-cookbook,anti-checklist,creation-gotchas,accessibility,jakub-krehel}.md .claude/skills/design-motion-principles/references/
```

- [ ] **Step 6: Update the spec with the deviations table and add `docs/superpowers/pitfalls.md`** (one line per finding so far: opt-in todo middleware; checkpointer needs better-sqlite3 ^12; resume value map keyed by interrupt id, to be confirmed in Task 1).

- [ ] **Step 7: Append `LOKI_TEST_INBOX=` to `.env`, commit**

```bash
echo 'LOKI_TEST_INBOX=' >> .env
git add -A && git commit -m "chore: scaffold Next.js app, design skills, deviations

Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>"
```

---

### Task 1: Spike — deepagents, checkpointer, interrupt, resume, stream

**Gate:** if this fails, stop and decide the fallback with the user. Do not start Task 2.

**Files:**
- Create: `tests/support/scripted-model.ts`, `scripts/spike.ts`

**Interfaces:**
- Produces: `ScriptedModel` (a `BaseChatModel` that replays scripted `AIMessage`s; `bindTools()` returns `this`), and written findings in `docs/superpowers/pitfalls.md` on: (a) tool call id access, (b) interrupt id in `getState().tasks[].interrupts`, (c) resume with `new Command({ resume })` for single and map forms, (d) behavior after a fresh `createDeepAgent` on the same thread and checkpointer file (simulates restart), (e) the `values` stream shape.

- [ ] **Step 1: Write `tests/support/scripted-model.ts`**

```ts
import { BaseChatModel } from "@langchain/core/language_models/chat_models";
import { AIMessage } from "@langchain/core/messages";
import type { ChatResult } from "@langchain/core/outputs";

export class ScriptedModel extends BaseChatModel {
  private i = 0;
  constructor(private script: AIMessage[]) {
    super({});
  }
  _llmType() {
    return "scripted";
  }
  bindTools() {
    return this;
  }
  async _generate(): Promise<ChatResult> {
    const m = this.script[Math.min(this.i++, this.script.length - 1)];
    return { generations: [{ text: typeof m.content === "string" ? m.content : "", message: m }] };
  }
}
```

- [ ] **Step 2: Write `scripts/spike.ts`**

```ts
import { createDeepAgent } from "deepagents";
import { tool } from "@langchain/core/tools";
import { AIMessage } from "@langchain/core/messages";
import { Command, interrupt, isGraphInterrupt } from "@langchain/langgraph";
import { SqliteSaver } from "@langchain/langgraph-checkpoint-sqlite";
import { z } from "zod";
import fs from "node:fs";
import { ScriptedModel } from "../tests/support/scripted-model";

const dbPath = "data/spike-checkpoints.db";
fs.mkdirSync("data", { recursive: true });
for (const f of [dbPath, `${dbPath}-wal`, `${dbPath}-shm`]) fs.rmSync(f, { force: true });

const seen: string[] = [];
const sendTool = tool(
  async (args: { to: string }, config) => {
    seen.push(`toolCallId=${config?.toolCall?.id ?? "MISSING"}`);
    const decision = interrupt({ kind: "approval", to: args.to });
    return `decision:${JSON.stringify(decision)}`;
  },
  { name: "send_message", description: "send", schema: z.object({ to: z.string() }) },
);

function makeAgent() {
  const model = new ScriptedModel([
    new AIMessage({ content: "", tool_calls: [{ id: "call_1", name: "send_message", args: { to: "a@b.c" } }] }),
    new AIMessage({ content: "Done." }),
  ]);
  return createDeepAgent({
    model,
    tools: [sendTool],
    systemPrompt: "test",
    checkpointer: SqliteSaver.fromConnString(dbPath),
  });
}

const config = { configurable: { thread_id: "spike-1" }, recursionLimit: 14 };

async function main() {
  let agent = makeAgent();
  let last: any;
  for await (const chunk of await agent.stream({ messages: [{ role: "user", content: "go" }] }, { ...config, streamMode: "values" })) {
    last = chunk;
  }
  console.log("values chunk keys:", Object.keys(last ?? {}));
  let state = await agent.getState(config);
  const pending = state.tasks.flatMap((t: any) => t.interrupts ?? []);
  console.log("pending interrupts:", JSON.stringify(pending));
  if (!pending.length) throw new Error("FAIL: no pending interrupt after stream");

  // simulate restart: brand new agent + new saver on the same file
  agent = makeAgent();
  state = await agent.getState(config);
  const pending2 = state.tasks.flatMap((t: any) => t.interrupts ?? []);
  if (!pending2.length) throw new Error("FAIL: interrupt lost after restart");
  console.log("PASS restart keeps pending interrupt");

  const id = pending2[0].id as string | undefined;
  console.log("interrupt id:", id ?? "ABSENT");
  const resume = id ? { [id]: { decision: "approve" } } : { decision: "approve" };
  const texts: string[] = [];
  for await (const chunk of await agent.stream(new Command({ resume }), { ...config, streamMode: "values" })) {
    const m = chunk.messages?.at(-1);
    if (m) texts.push(`${m._getType?.() ?? m.type}:${String(m.content).slice(0, 40)}`);
  }
  console.log("after resume:", texts.at(-1));
  console.log(seen.join(" "));
  const finalState = await agent.getState(config);
  console.log("PASS resume completes:", finalState.tasks.every((t: any) => !(t.interrupts?.length)));
}
main().catch((e) => {
  if (isGraphInterrupt(e)) console.log("graph interrupt thrown out of stream");
  console.error(e);
  process.exit(1);
});
```

- [ ] **Step 3: Run it**

Run: `npx tsx scripts/spike.ts`
Expected: prints `PASS restart keeps pending interrupt`, an interrupt id (or `ABSENT`), `toolCallId=call_1`, and `PASS resume completes: true`.
If the ScriptedModel is rejected by `createDeepAgent` (e.g. missing methods), fix the class until it works; that is part of the spike.

- [ ] **Step 4: Real-model smoke (one cheap call)**

Add to `scripts/spike.ts` a second function guarded by `process.argv.includes("--live")` that builds the same agent with `new ChatAnthropic({ model: process.env.LOKI_MODEL ?? "claude-sonnet-5-5" })`, a `ping` tool with no side effects, and asks "call ping once then say done". Run: `set -a; . ./.env; set +a; npx tsx scripts/spike.ts --live`.
Expected: the model calls `ping` and ends. Confirms the Anthropic key, model id, and tool calling through deepagents.

- [ ] **Step 5: Record findings in `docs/superpowers/pitfalls.md`, commit**

If any of (a)–(e) differs from what Tasks 5 and 6 assume, edit those tasks' code in this plan now, before continuing.

```bash
git add -A && git commit -m "spike: verify deepagents interrupt, resume, checkpointer persistence

Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>"
```

---

### Task 2: Types, env, and the store

**Files:**
- Create: `src/types.ts`, `src/lib/env.ts`, `src/store/db.ts`, `src/store/events.ts`, `src/store/missions.ts`, `src/store/people.ts`, `src/store/work.ts`, `src/store/seller.ts`
- Test: `tests/store.test.ts`

**Interfaces (Produces):**
```ts
// src/types.ts
export type RelationshipStatus = "identified" | "contacted" | "replied" | "meeting_held" | "confirmed_advocate";
export const RELATIONSHIP_ORDER: RelationshipStatus[];
export type ActionStatus = "planned" | "drafted" | "awaiting_approval" | "approved" | "executed" | "failed" | "paused";
export type MissionStatus = "working" | "awaiting_seller" | "awaiting_signal" | "scheduled" | "paused" | "milestone";
export interface Rules { approve_first_email: boolean; approve_executives: boolean; draft_inbound_replies: boolean; linkedin_actions: "human_task_only" | "allowed" }
export interface Profile { products_text: string; icp_text: string; playbook_text: string; rules: Rules; updated_at: string }
export interface Mission { id: string; company: string; domain: string | null; goal: string; status: MissionStatus; thread_id: string; last_checked_at: string | null; next_check_at: string | null; follow_up_at: string | null; follow_up_note: string | null; summary: string | null; created_at: string }
export interface Evidence { claim: string; source_url?: string }
export interface Stakeholder { id: string; mission_id: string; name: string; title: string | null; role_hypothesis: string; evidence: Evidence[]; confidence: "low" | "medium" | "high"; relationship_status: RelationshipStatus; is_missing_role: boolean; priority: number; prev_priority: number | null; profile_url: string | null; rationale: string | null; updated_at: string }
export interface PlanStep { text: string; status: "next" | "queued" | "done" | "held" }
export interface Plan { id: number; mission_id: string; headline: string; steps: PlanStep[]; reason: string; trigger_event_id: number | null; created_at: string }
export interface LokiEvent { seq: number; mission_id: string; type: string; payload: Record<string, unknown>; is_demo: boolean; processed_at: string | null; created_at: string }
export interface Action { id: string; mission_id: string; tool_call_id: string; tool: string; arguments: Record<string, unknown>; why: string; status: ActionStatus; result: Record<string, unknown> | null; created_at: string; updated_at: string }
export interface HumanTask { id: string; mission_id: string; person: string; action: string; why: string; url: string | null; suggested_copy: string | null; status: "open" | "done" | "dismissed" | "deferred"; created_at: string }
export interface SellerMemory { id: string; scope: "account" | "future"; kind: string; text: string; source_mission_id: string | null; created_at: string }
```
```ts
// src/store/db.ts
export function getDb(): Database.Database;
export function resetDbForTests(): void; // closes and clears the global; next getDb() reopens LOKI_DB_PATH
// src/store/events.ts
export function appendEvent(missionId: string, type: string, payload: Record<string, unknown>, opts?: { isDemo?: boolean }): LokiEvent;
export function listEventsAfter(missionId: string, afterSeq: number): LokiEvent[];
export function listUnprocessedEvents(missionId: string, types: string[]): LokiEvent[];
export function markEventsProcessed(seqs: number[]): void;
export function subscribe(missionId: string, cb: (e: LokiEvent) => void): () => void;
// src/store/missions.ts
export function createMission(input: { company: string; goal: string; domain?: string | null }): Mission;
export function getMission(id: string): Mission | null;
export function listMissions(): Mission[];
export function updateMission(id: string, patch: Partial<Omit<Mission, "id" | "created_at">>): Mission;
export function listDueMissions(nowIso: string): Mission[];
export function insertPlan(p: { mission_id: string; headline: string; steps: PlanStep[]; reason: string; trigger_event_id: number | null }): Plan;
export function latestPlans(missionId: string, n: number): Plan[]; // newest first
// src/store/people.ts
export function upsertStakeholder(input: Omit<Stakeholder, "id" | "updated_at" | "prev_priority"> & { id?: string }): Stakeholder; // matches by (mission_id, lower(name)) or (mission_id, role_hypothesis) for missing roles; sets prev_priority when priority changes
export function listStakeholders(missionId: string): Stakeholder[];
export function getStakeholder(id: string): Stakeholder | null;
export function setRelationshipStatus(id: string, status: RelationshipStatus): Stakeholder; // throws if not exactly one step forward or same
export function findStakeholderByName(missionId: string, name: string): Stakeholder | null;
// src/store/work.ts
export function upsertAction(input: { mission_id: string; tool_call_id: string; tool: string; arguments: Record<string, unknown>; why: string; status: ActionStatus }): { action: Action; created: boolean };
export function updateAction(id: string, patch: { status?: ActionStatus; result?: Record<string, unknown> | null }): Action;
export function getAction(id: string): Action | null;
export function listActions(missionId: string): Action[];
export function pauseOpenActions(missionId: string): number; // statuses planned|drafted|awaiting_approval -> paused
export function countExecutedSends(missionId: string, recipientName: string): number;
export function createHumanTask(input: Omit<HumanTask, "id" | "status" | "created_at">): HumanTask;
export function listHumanTasks(missionId: string): HumanTask[];
export function setHumanTaskStatus(id: string, status: HumanTask["status"]): HumanTask;
// src/store/seller.ts
export function getProfile(): Profile;
export function saveProfile(p: { products_text: string; icp_text: string; playbook_text: string; rules: Rules }): Profile;
export function profileIsEmpty(p: Profile): boolean; // true if any of the three texts is blank after trim
export function addMemory(m: Omit<SellerMemory, "id" | "created_at">): SellerMemory;
export function listMemoriesFor(missionId: string): SellerMemory[]; // all scope=future plus scope=account for this mission
```

- [ ] **Step 1: Write the failing store tests (`tests/store.test.ts`)**

```ts
import { beforeEach, describe, expect, it } from "vitest";
import { resetDbForTests } from "@/store/db";
import { appendEvent, listEventsAfter, listUnprocessedEvents, markEventsProcessed, subscribe } from "@/store/events";
import { createMission, insertPlan, latestPlans, listDueMissions, updateMission } from "@/store/missions";
import { listStakeholders, setRelationshipStatus, upsertStakeholder } from "@/store/people";
import { countExecutedSends, pauseOpenActions, updateAction, upsertAction } from "@/store/work";
import { addMemory, getProfile, listMemoriesFor, profileIsEmpty, saveProfile } from "@/store/seller";

beforeEach(() => {
  process.env.LOKI_DB_PATH = ":memory:";
  resetDbForTests();
});

const rules = { approve_first_email: true, approve_executives: true, draft_inbound_replies: true, linkedin_actions: "human_task_only" as const };

describe("events", () => {
  it("lists only events after a seq (SSE replay) with no duplicates", () => {
    const m = createMission({ company: "Acme", goal: "g" });
    const a = appendEvent(m.id, "run.started", {});
    const b = appendEvent(m.id, "agent.message", { text: "hi" });
    const c = appendEvent(m.id, "run.ended", {});
    expect(listEventsAfter(m.id, 0).map((e) => e.seq)).toEqual([a.seq, b.seq, c.seq]);
    expect(listEventsAfter(m.id, b.seq).map((e) => e.seq)).toEqual([c.seq]);
  });
  it("notifies subscribers and stops after unsubscribe", () => {
    const m = createMission({ company: "Acme", goal: "g" });
    const got: number[] = [];
    const off = subscribe(m.id, (e) => got.push(e.seq));
    const e1 = appendEvent(m.id, "x", {});
    off();
    appendEvent(m.id, "x", {});
    expect(got).toEqual([e1.seq]);
  });
  it("tracks unprocessed demo events", () => {
    const m = createMission({ company: "Acme", goal: "g" });
    const e = appendEvent(m.id, "signal.demo", { summary: "s" }, { isDemo: true });
    expect(listUnprocessedEvents(m.id, ["signal.demo"]).map((x) => x.seq)).toEqual([e.seq]);
    markEventsProcessed([e.seq]);
    expect(listUnprocessedEvents(m.id, ["signal.demo"])).toEqual([]);
  });
});

describe("missions and plans", () => {
  it("finds due missions by next_check_at", () => {
    const m = createMission({ company: "Acme", goal: "g" });
    updateMission(m.id, { status: "awaiting_signal", next_check_at: "2026-01-01T00:00:00.000Z" });
    expect(listDueMissions("2026-01-02T00:00:00.000Z").map((x) => x.id)).toEqual([m.id]);
    expect(listDueMissions("2025-12-31T00:00:00.000Z")).toEqual([]);
  });
  it("returns newest plans first", () => {
    const m = createMission({ company: "Acme", goal: "g" });
    insertPlan({ mission_id: m.id, headline: "one", steps: [], reason: "r", trigger_event_id: null });
    insertPlan({ mission_id: m.id, headline: "two", steps: [], reason: "r", trigger_event_id: 5 });
    expect(latestPlans(m.id, 2).map((p) => p.headline)).toEqual(["two", "one"]);
  });
});

describe("stakeholders", () => {
  const base = { mission_id: "", name: "Ada Lee", title: "VP Eng", role_hypothesis: "potential_champion", evidence: [], confidence: "low" as const, relationship_status: "identified" as const, is_missing_role: false, priority: 3, profile_url: null, rationale: null };
  it("upserts by name and records previous priority", () => {
    const m = createMission({ company: "Acme", goal: "g" });
    const a = upsertStakeholder({ ...base, mission_id: m.id });
    const b = upsertStakeholder({ ...base, mission_id: m.id, priority: 1 });
    expect(b.id).toBe(a.id);
    expect(b.prev_priority).toBe(3);
    expect(listStakeholders(m.id)).toHaveLength(1);
  });
  it("only moves relationship status one step forward", () => {
    const m = createMission({ company: "Acme", goal: "g" });
    const s = upsertStakeholder({ ...base, mission_id: m.id });
    expect(setRelationshipStatus(s.id, "contacted").relationship_status).toBe("contacted");
    expect(() => setRelationshipStatus(s.id, "confirmed_advocate")).toThrow();
    expect(() => setRelationshipStatus(s.id, "identified")).toThrow();
  });
});

describe("actions and tasks", () => {
  it("upsertAction is idempotent per tool_call_id", () => {
    const m = createMission({ company: "Acme", goal: "g" });
    const a = upsertAction({ mission_id: m.id, tool_call_id: "c1", tool: "send_message", arguments: {}, why: "w", status: "awaiting_approval" });
    const b = upsertAction({ mission_id: m.id, tool_call_id: "c1", tool: "send_message", arguments: {}, why: "w", status: "awaiting_approval" });
    expect(a.created).toBe(true);
    expect(b.created).toBe(false);
    expect(b.action.id).toBe(a.action.id);
  });
  it("pauses open actions and counts executed sends per recipient", () => {
    const m = createMission({ company: "Acme", goal: "g" });
    const open = upsertAction({ mission_id: m.id, tool_call_id: "c1", tool: "send_message", arguments: { recipient_name: "Ada Lee" }, why: "w", status: "awaiting_approval" }).action;
    const done = upsertAction({ mission_id: m.id, tool_call_id: "c2", tool: "send_message", arguments: { recipient_name: "Ada Lee" }, why: "w", status: "planned" }).action;
    updateAction(done.id, { status: "executed" });
    expect(countExecutedSends(m.id, "ada lee")).toBe(1);
    expect(pauseOpenActions(m.id)).toBe(1);
    expect(open.id).toBeTruthy();
  });
});

describe("seller profile and memory", () => {
  it("treats a blank text field as empty", () => {
    expect(profileIsEmpty(getProfile())).toBe(true);
    saveProfile({ products_text: "x", icp_text: "  ", playbook_text: "z", rules });
    expect(profileIsEmpty(getProfile())).toBe(true);
    saveProfile({ products_text: "x", icp_text: "y", playbook_text: "z", rules });
    expect(profileIsEmpty(getProfile())).toBe(false);
  });
  it("loads future memories everywhere and account memories only for their mission", () => {
    const m1 = createMission({ company: "A", goal: "g" });
    const m2 = createMission({ company: "B", goal: "g" });
    addMemory({ scope: "future", kind: "strategy", text: "no execs first", source_mission_id: m1.id });
    addMemory({ scope: "account", kind: "strategy", text: "only here", source_mission_id: m1.id });
    expect(listMemoriesFor(m1.id).map((x) => x.text).sort()).toEqual(["no execs first", "only here"]);
    expect(listMemoriesFor(m2.id).map((x) => x.text)).toEqual(["no execs first"]);
  });
});
```

- [ ] **Step 2: Run to confirm failure**

Run: `npx vitest run tests/store.test.ts`
Expected: FAIL (modules not found).

- [ ] **Step 3: Implement `src/types.ts`** exactly as the interface block above (export the types, plus `RELATIONSHIP_ORDER = ["identified","contacted","replied","meeting_held","confirmed_advocate"]`).

- [ ] **Step 4: Implement `src/lib/env.ts`**

```ts
export const env = {
  get model() { return process.env.LOKI_MODEL ?? "claude-sonnet-5-5"; },
  get ruleModel() { return process.env.LOKI_RULE_MODEL ?? "claude-haiku-5-5"; },
  get heartbeatSeconds() { return Number(process.env.LOKI_HEARTBEAT_SECONDS ?? 20); },
  get liveSignals() { return process.env.LOKI_LIVE_SIGNALS === "1"; },
  get dbPath() { return process.env.LOKI_DB_PATH ?? "data/loki.db"; },
  get checkpointPath() { return process.env.LOKI_CHECKPOINT_PATH ?? "data/loki-checkpoints.db"; },
  get testInbox() { return process.env.LOKI_TEST_INBOX ?? ""; },
  get nylasGrant() { return process.env.NYLAS_GRANT_ID ?? ""; },
  get nylasUri() { return process.env.NYLAS_API_URI ?? "https://api.us.nylas.com"; },
};
```

- [ ] **Step 5: Implement `src/store/db.ts`**

```ts
import Database from "better-sqlite3";
import fs from "node:fs";
import path from "node:path";
import { env } from "@/lib/env";

const g = globalThis as unknown as { __lokiDb?: Database.Database };

const SCHEMA = `
CREATE TABLE IF NOT EXISTS seller_profile (
  id TEXT PRIMARY KEY, products_text TEXT NOT NULL DEFAULT '', icp_text TEXT NOT NULL DEFAULT '',
  playbook_text TEXT NOT NULL DEFAULT '', compiled_rules TEXT NOT NULL DEFAULT '{}', updated_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS mission (
  id TEXT PRIMARY KEY, company TEXT NOT NULL, domain TEXT, goal TEXT NOT NULL, status TEXT NOT NULL,
  thread_id TEXT NOT NULL, last_checked_at TEXT, next_check_at TEXT, follow_up_at TEXT, follow_up_note TEXT,
  summary TEXT, created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS stakeholder (
  id TEXT PRIMARY KEY, mission_id TEXT NOT NULL, name TEXT NOT NULL, title TEXT, role_hypothesis TEXT NOT NULL,
  evidence TEXT NOT NULL DEFAULT '[]', confidence TEXT NOT NULL, relationship_status TEXT NOT NULL,
  is_missing_role INTEGER NOT NULL DEFAULT 0, priority INTEGER NOT NULL DEFAULT 3, prev_priority INTEGER,
  profile_url TEXT, rationale TEXT, updated_at TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS idx_stakeholder_mission ON stakeholder(mission_id);
CREATE TABLE IF NOT EXISTS event (
  seq INTEGER PRIMARY KEY AUTOINCREMENT, mission_id TEXT NOT NULL, type TEXT NOT NULL, payload TEXT NOT NULL,
  is_demo INTEGER NOT NULL DEFAULT 0, processed_at TEXT, created_at TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS idx_event_mission ON event(mission_id, seq);
CREATE TABLE IF NOT EXISTS action (
  id TEXT PRIMARY KEY, mission_id TEXT NOT NULL, tool_call_id TEXT NOT NULL, tool TEXT NOT NULL,
  arguments TEXT NOT NULL, why TEXT NOT NULL, status TEXT NOT NULL, result TEXT,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL, UNIQUE(mission_id, tool_call_id));
CREATE TABLE IF NOT EXISTS human_task (
  id TEXT PRIMARY KEY, mission_id TEXT NOT NULL, person TEXT NOT NULL, action TEXT NOT NULL, why TEXT NOT NULL,
  url TEXT, suggested_copy TEXT, status TEXT NOT NULL DEFAULT 'open', created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS seller_memory (
  id TEXT PRIMARY KEY, scope TEXT NOT NULL, kind TEXT NOT NULL, text TEXT NOT NULL,
  source_mission_id TEXT, created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS plan (
  id INTEGER PRIMARY KEY AUTOINCREMENT, mission_id TEXT NOT NULL, headline TEXT NOT NULL, steps TEXT NOT NULL,
  reason TEXT NOT NULL, trigger_event_id INTEGER, created_at TEXT NOT NULL);
`;

export function getDb(): Database.Database {
  if (!g.__lokiDb) {
    const p = env.dbPath;
    if (p !== ":memory:") fs.mkdirSync(path.dirname(p), { recursive: true });
    const db = new Database(p);
    if (p !== ":memory:") db.pragma("journal_mode = WAL");
    db.exec(SCHEMA);
    g.__lokiDb = db;
  }
  return g.__lokiDb;
}

export function resetDbForTests(): void {
  g.__lokiDb?.close();
  g.__lokiDb = undefined;
}

export const nowIso = () => new Date().toISOString();
```

- [ ] **Step 6: Implement `src/store/events.ts`**

```ts
import { EventEmitter } from "node:events";
import { getDb, nowIso } from "./db";
import type { LokiEvent } from "@/types";

const g = globalThis as unknown as { __lokiBus?: EventEmitter };
const bus = (g.__lokiBus ??= new EventEmitter().setMaxListeners(100));

type Row = { seq: number; mission_id: string; type: string; payload: string; is_demo: number; processed_at: string | null; created_at: string };
const map = (r: Row): LokiEvent => ({ ...r, payload: JSON.parse(r.payload), is_demo: !!r.is_demo });

export function appendEvent(missionId: string, type: string, payload: Record<string, unknown>, opts: { isDemo?: boolean } = {}): LokiEvent {
  const created_at = nowIso();
  const info = getDb()
    .prepare("INSERT INTO event (mission_id,type,payload,is_demo,created_at) VALUES (?,?,?,?,?)")
    .run(missionId, type, JSON.stringify(payload), opts.isDemo ? 1 : 0, created_at);
  const ev: LokiEvent = { seq: Number(info.lastInsertRowid), mission_id: missionId, type, payload, is_demo: !!opts.isDemo, processed_at: null, created_at };
  bus.emit(`m:${missionId}`, ev);
  return ev;
}

export function listEventsAfter(missionId: string, afterSeq: number): LokiEvent[] {
  return (getDb().prepare("SELECT * FROM event WHERE mission_id=? AND seq>? ORDER BY seq").all(missionId, afterSeq) as Row[]).map(map);
}

export function listUnprocessedEvents(missionId: string, types: string[]): LokiEvent[] {
  const q = `SELECT * FROM event WHERE mission_id=? AND processed_at IS NULL AND type IN (${types.map(() => "?").join(",")}) ORDER BY seq`;
  return (getDb().prepare(q).all(missionId, ...types) as Row[]).map(map);
}

export function markEventsProcessed(seqs: number[]): void {
  const st = getDb().prepare("UPDATE event SET processed_at=? WHERE seq=?");
  const t = nowIso();
  for (const s of seqs) st.run(t, s);
}

export function subscribe(missionId: string, cb: (e: LokiEvent) => void): () => void {
  const key = `m:${missionId}`;
  bus.on(key, cb);
  return () => bus.off(key, cb);
}
```

- [ ] **Step 7: Implement `src/store/missions.ts`, `people.ts`, `work.ts`, `seller.ts`**

```ts
// src/store/missions.ts
import { randomUUID } from "node:crypto";
import { getDb, nowIso } from "./db";
import type { Mission, Plan, PlanStep } from "@/types";

export function createMission(input: { company: string; goal: string; domain?: string | null }): Mission {
  const id = randomUUID();
  const m: Mission = { id, company: input.company, domain: input.domain ?? null, goal: input.goal, status: "working", thread_id: id, last_checked_at: null, next_check_at: null, follow_up_at: null, follow_up_note: null, summary: null, created_at: nowIso() };
  getDb().prepare("INSERT INTO mission (id,company,domain,goal,status,thread_id,created_at) VALUES (?,?,?,?,?,?,?)").run(m.id, m.company, m.domain, m.goal, m.status, m.thread_id, m.created_at);
  return m;
}
export function getMission(id: string): Mission | null {
  return (getDb().prepare("SELECT * FROM mission WHERE id=?").get(id) as Mission | undefined) ?? null;
}
export function listMissions(): Mission[] {
  return getDb().prepare("SELECT * FROM mission ORDER BY created_at DESC").all() as Mission[];
}
export function updateMission(id: string, patch: Partial<Omit<Mission, "id" | "created_at">>): Mission {
  const keys = Object.keys(patch);
  if (keys.length) {
    getDb().prepare(`UPDATE mission SET ${keys.map((k) => `${k}=@${k}`).join(",")} WHERE id=@id`).run({ ...patch, id });
  }
  return getMission(id)!;
}
export function listDueMissions(nowIsoStr: string): Mission[] {
  return getDb()
    .prepare("SELECT * FROM mission WHERE status NOT IN ('paused','working') AND next_check_at IS NOT NULL AND next_check_at<=? ORDER BY next_check_at")
    .all(nowIsoStr) as Mission[];
}
type PlanRow = Omit<Plan, "steps"> & { steps: string };
const mapPlan = (r: PlanRow): Plan => ({ ...r, steps: JSON.parse(r.steps) });
export function insertPlan(p: { mission_id: string; headline: string; steps: PlanStep[]; reason: string; trigger_event_id: number | null }): Plan {
  const created_at = nowIso();
  const info = getDb().prepare("INSERT INTO plan (mission_id,headline,steps,reason,trigger_event_id,created_at) VALUES (?,?,?,?,?,?)").run(p.mission_id, p.headline, JSON.stringify(p.steps), p.reason, p.trigger_event_id, created_at);
  return { id: Number(info.lastInsertRowid), ...p, created_at };
}
export function latestPlans(missionId: string, n: number): Plan[] {
  return (getDb().prepare("SELECT * FROM plan WHERE mission_id=? ORDER BY id DESC LIMIT ?").all(missionId, n) as PlanRow[]).map(mapPlan);
}
```

```ts
// src/store/people.ts
import { randomUUID } from "node:crypto";
import { getDb, nowIso } from "./db";
import { RELATIONSHIP_ORDER, type RelationshipStatus, type Stakeholder } from "@/types";

type Row = Omit<Stakeholder, "evidence" | "is_missing_role"> & { evidence: string; is_missing_role: number };
const map = (r: Row): Stakeholder => ({ ...r, evidence: JSON.parse(r.evidence), is_missing_role: !!r.is_missing_role });

export function listStakeholders(missionId: string): Stakeholder[] {
  return (getDb().prepare("SELECT * FROM stakeholder WHERE mission_id=? ORDER BY priority, name").all(missionId) as Row[]).map(map);
}
export function getStakeholder(id: string): Stakeholder | null {
  const r = getDb().prepare("SELECT * FROM stakeholder WHERE id=?").get(id) as Row | undefined;
  return r ? map(r) : null;
}
export function findStakeholderByName(missionId: string, name: string): Stakeholder | null {
  const r = getDb().prepare("SELECT * FROM stakeholder WHERE mission_id=? AND lower(name)=lower(?) AND is_missing_role=0").get(missionId, name) as Row | undefined;
  return r ? map(r) : null;
}
export function upsertStakeholder(input: Omit<Stakeholder, "id" | "updated_at" | "prev_priority"> & { id?: string }): Stakeholder {
  const db = getDb();
  const existing = input.is_missing_role
    ? (db.prepare("SELECT * FROM stakeholder WHERE mission_id=? AND is_missing_role=1 AND role_hypothesis=?").get(input.mission_id, input.role_hypothesis) as Row | undefined)
    : (db.prepare("SELECT * FROM stakeholder WHERE mission_id=? AND lower(name)=lower(?) AND is_missing_role=0").get(input.mission_id, input.name) as Row | undefined);
  const updated_at = nowIso();
  if (existing) {
    const prev = existing.priority !== input.priority ? existing.priority : existing.prev_priority;
    db.prepare("UPDATE stakeholder SET title=?, role_hypothesis=?, evidence=?, confidence=?, priority=?, prev_priority=?, profile_url=?, rationale=?, updated_at=? WHERE id=?").run(
      input.title, input.role_hypothesis, JSON.stringify(input.evidence), input.confidence, input.priority, prev, input.profile_url, input.rationale, updated_at, existing.id);
    return getStakeholder(existing.id)!;
  }
  const id = input.id ?? randomUUID();
  db.prepare("INSERT INTO stakeholder (id,mission_id,name,title,role_hypothesis,evidence,confidence,relationship_status,is_missing_role,priority,prev_priority,profile_url,rationale,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)").run(
    id, input.mission_id, input.name, input.title, input.role_hypothesis, JSON.stringify(input.evidence), input.confidence, input.relationship_status, input.is_missing_role ? 1 : 0, input.priority, null, input.profile_url, input.rationale, updated_at);
  return getStakeholder(id)!;
}
export function setRelationshipStatus(id: string, status: RelationshipStatus): Stakeholder {
  const s = getStakeholder(id);
  if (!s) throw new Error("stakeholder not found");
  const from = RELATIONSHIP_ORDER.indexOf(s.relationship_status);
  const to = RELATIONSHIP_ORDER.indexOf(status);
  if (to !== from + 1 && to !== from) throw new Error(`relationship cannot move from ${s.relationship_status} to ${status}`);
  getDb().prepare("UPDATE stakeholder SET relationship_status=?, updated_at=? WHERE id=?").run(status, nowIso(), id);
  return getStakeholder(id)!;
}
```

```ts
// src/store/work.ts
import { randomUUID } from "node:crypto";
import { getDb, nowIso } from "./db";
import type { Action, ActionStatus, HumanTask } from "@/types";

type ARow = Omit<Action, "arguments" | "result"> & { arguments: string; result: string | null };
const mapA = (r: ARow): Action => ({ ...r, arguments: JSON.parse(r.arguments), result: r.result ? JSON.parse(r.result) : null });

export function getAction(id: string): Action | null {
  const r = getDb().prepare("SELECT * FROM action WHERE id=?").get(id) as ARow | undefined;
  return r ? mapA(r) : null;
}
export function listActions(missionId: string): Action[] {
  return (getDb().prepare("SELECT * FROM action WHERE mission_id=? ORDER BY created_at").all(missionId) as ARow[]).map(mapA);
}
export function upsertAction(i: { mission_id: string; tool_call_id: string; tool: string; arguments: Record<string, unknown>; why: string; status: ActionStatus }): { action: Action; created: boolean } {
  const db = getDb();
  const ex = db.prepare("SELECT * FROM action WHERE mission_id=? AND tool_call_id=?").get(i.mission_id, i.tool_call_id) as ARow | undefined;
  if (ex) return { action: mapA(ex), created: false };
  const id = randomUUID();
  const t = nowIso();
  db.prepare("INSERT INTO action (id,mission_id,tool_call_id,tool,arguments,why,status,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?)").run(id, i.mission_id, i.tool_call_id, i.tool, JSON.stringify(i.arguments), i.why, i.status, t, t);
  return { action: getAction(id)!, created: true };
}
export function updateAction(id: string, patch: { status?: ActionStatus; result?: Record<string, unknown> | null }): Action {
  const cur = getAction(id)!;
  getDb().prepare("UPDATE action SET status=?, result=?, updated_at=? WHERE id=?").run(patch.status ?? cur.status, JSON.stringify(patch.result ?? cur.result), nowIso(), id);
  return getAction(id)!;
}
export function pauseOpenActions(missionId: string): number {
  return Number(getDb().prepare("UPDATE action SET status='paused', updated_at=? WHERE mission_id=? AND status IN ('planned','drafted','awaiting_approval')").run(nowIso(), missionId).changes);
}
export function countExecutedSends(missionId: string, recipientName: string): number {
  return listActions(missionId).filter((a) => a.tool === "send_message" && a.status === "executed" && String(a.arguments.recipient_name ?? "").toLowerCase() === recipientName.toLowerCase()).length;
}
export function createHumanTask(i: Omit<HumanTask, "id" | "status" | "created_at">): HumanTask {
  const id = randomUUID();
  const created_at = nowIso();
  getDb().prepare("INSERT INTO human_task (id,mission_id,person,action,why,url,suggested_copy,status,created_at) VALUES (?,?,?,?,?,?,?,?,?)").run(id, i.mission_id, i.person, i.action, i.why, i.url, i.suggested_copy, "open", created_at);
  return { id, ...i, status: "open", created_at };
}
export function listHumanTasks(missionId: string): HumanTask[] {
  return getDb().prepare("SELECT * FROM human_task WHERE mission_id=? ORDER BY created_at").all(missionId) as HumanTask[];
}
export function setHumanTaskStatus(id: string, status: HumanTask["status"]): HumanTask {
  getDb().prepare("UPDATE human_task SET status=? WHERE id=?").run(status, id);
  return getDb().prepare("SELECT * FROM human_task WHERE id=?").get(id) as HumanTask;
}
```

```ts
// src/store/seller.ts
import { randomUUID } from "node:crypto";
import { getDb, nowIso } from "./db";
import type { Profile, Rules, SellerMemory } from "@/types";

export const DEFAULT_RULES: Rules = { approve_first_email: true, approve_executives: true, draft_inbound_replies: true, linkedin_actions: "human_task_only" };

export function getProfile(): Profile {
  const r = getDb().prepare("SELECT * FROM seller_profile WHERE id='demo'").get() as { products_text: string; icp_text: string; playbook_text: string; compiled_rules: string; updated_at: string } | undefined;
  if (!r) return { products_text: "", icp_text: "", playbook_text: "", rules: DEFAULT_RULES, updated_at: nowIso() };
  const parsed = JSON.parse(r.compiled_rules || "{}");
  return { products_text: r.products_text, icp_text: r.icp_text, playbook_text: r.playbook_text, rules: { ...DEFAULT_RULES, ...parsed }, updated_at: r.updated_at };
}
export function saveProfile(p: { products_text: string; icp_text: string; playbook_text: string; rules: Rules }): Profile {
  getDb().prepare(`INSERT INTO seller_profile (id,products_text,icp_text,playbook_text,compiled_rules,updated_at) VALUES ('demo',?,?,?,?,?)
    ON CONFLICT(id) DO UPDATE SET products_text=excluded.products_text, icp_text=excluded.icp_text, playbook_text=excluded.playbook_text, compiled_rules=excluded.compiled_rules, updated_at=excluded.updated_at`).run(p.products_text, p.icp_text, p.playbook_text, JSON.stringify(p.rules), nowIso());
  return getProfile();
}
export const profileIsEmpty = (p: Profile) => !p.products_text.trim() || !p.icp_text.trim() || !p.playbook_text.trim();
export function addMemory(m: Omit<SellerMemory, "id" | "created_at">): SellerMemory {
  const id = randomUUID();
  const created_at = nowIso();
  getDb().prepare("INSERT INTO seller_memory (id,scope,kind,text,source_mission_id,created_at) VALUES (?,?,?,?,?,?)").run(id, m.scope, m.kind, m.text, m.source_mission_id, created_at);
  return { id, ...m, created_at };
}
export function listMemoriesFor(missionId: string): SellerMemory[] {
  return getDb().prepare("SELECT * FROM seller_memory WHERE scope='future' OR (scope='account' AND source_mission_id=?) ORDER BY created_at").all(missionId) as SellerMemory[];
}
```

- [ ] **Step 8: Run tests to confirm they pass**

Run: `npx vitest run tests/store.test.ts`
Expected: all PASS.

- [ ] **Step 9: Commit** (`feat: store, types, env`)

---

### Task 3: Providers (Crustdata, Exa, Nylas)

**Files:**
- Create: `src/providers/crustdata.ts`, `src/providers/exa.ts`, `src/providers/nylas.ts`, `scripts/live-check.ts`
- Test: `tests/providers.test.ts`

**Interfaces (Produces):**
```ts
export interface Person { name: string; title: string | null; company: string | null; profile_url: string | null; headline: string | null; source: "crustdata" | "exa" }
export interface WebResult { title: string; url: string; excerpt: string; date: string | null }
export class ProviderError extends Error { constructor(provider: string, message: string, status?: number) }
// crustdata.ts
export function buildPersonSearchBody(i: { domain?: string; companyName?: string; titles?: string[]; seniority?: string[]; limit?: number }): object;
export function parsePersonSearchResponse(json: any): Person[];
export function searchPeople(i: Parameters<typeof buildPersonSearchBody>[0], fetchImpl?: typeof fetch): Promise<Person[]>;
// exa.ts
export function webSearch(i: { query: string; freshnessDays?: number; numResults?: number }, fetchImpl?: typeof fetch): Promise<WebResult[]>;
export function peopleSearch(i: { query: string; numResults?: number }, fetchImpl?: typeof fetch): Promise<Person[]>;
// nylas.ts
export function sendTestEmail(i: { subject: string; body: string; recipientName: string }, fetchImpl?: typeof fetch): Promise<{ provider_id: string; sent_to: string }>;
export function emailTransportReady(): boolean; // true only if NYLAS_API_KEY, NYLAS_GRANT_ID and LOKI_TEST_INBOX are all set
```

- [ ] **Step 1: Write failing tests (`tests/providers.test.ts`)**

```ts
import { describe, expect, it } from "vitest";
import { buildPersonSearchBody, parsePersonSearchResponse, searchPeople } from "@/providers/crustdata";
import { webSearch } from "@/providers/exa";
import { emailTransportReady, sendTestEmail } from "@/providers/nylas";
import { ProviderError } from "@/providers/crustdata";

const ok = (body: unknown) => (async () => new Response(JSON.stringify(body), { status: 200 })) as unknown as typeof fetch;
const fail = (status: number) => (async () => new Response("nope", { status })) as unknown as typeof fetch;

describe("crustdata", () => {
  it("builds a domain + seniority + title filter tree", () => {
    const b = buildPersonSearchBody({ domain: "stripe.com", seniority: ["Director"], titles: ["engineering", "platform"], limit: 5 }) as any;
    expect(b.limit).toBe(5);
    const conds = b.filters.conditions;
    expect(conds[0]).toEqual({ field: "experience.employment_details.current.company_website_domain", type: "in", value: ["stripe.com"] });
    expect(conds[1]).toEqual({ field: "experience.employment_details.current.seniority_level", type: "in", value: ["Director"] });
    expect(conds[2].op).toBe("or");
    expect(conds[2].conditions[0]).toEqual({ field: "experience.employment_details.current.title", type: "(.)", value: "engineering" });
  });
  it("falls back to company name when no domain", () => {
    const b = buildPersonSearchBody({ companyName: "Acme" }) as any;
    expect(JSON.stringify(b.filters)).toContain("current.company_name");
  });
  it("parses profiles into people", () => {
    const people = parsePersonSearchResponse({ profiles: [{ basic_profile: { name: "Jim K", current_title: "Head of Eng", headline: "Head of Eng at Stripe" }, experience: { employment_details: { current: [{ name: "Stripe" }] } }, social_handles: { professional_network_identifier: { profile_url: "https://linkedin.com/in/jim" } } }] });
    expect(people).toEqual([{ name: "Jim K", title: "Head of Eng", company: "Stripe", profile_url: "https://linkedin.com/in/jim", headline: "Head of Eng at Stripe", source: "crustdata" }]);
  });
  it("tolerates an empty response", () => {
    expect(parsePersonSearchResponse({})).toEqual([]);
  });
  it("turns a 4xx into a ProviderError", async () => {
    await expect(searchPeople({ domain: "x.com" }, fail(401))).rejects.toBeInstanceOf(ProviderError);
  });
});

describe("exa", () => {
  it("maps results and surfaces a 402 as a ProviderError", async () => {
    const r = await webSearch({ query: "q" }, ok({ results: [{ title: "T", url: "https://u", text: "body", publishedDate: "2026-09-01" }] }));
    expect(r).toEqual([{ title: "T", url: "https://u", excerpt: "body", date: "2026-09-01" }]);
    await expect(webSearch({ query: "q" }, fail(402))).rejects.toBeInstanceOf(ProviderError);
  });
});

describe("nylas", () => {
  it("is not ready without grant and inbox", () => {
    delete process.env.NYLAS_GRANT_ID;
    delete process.env.LOKI_TEST_INBOX;
    expect(emailTransportReady()).toBe(false);
  });
  it("always sends to the test inbox, never the prospect, and tags the subject", async () => {
    process.env.NYLAS_API_KEY = "k";
    process.env.NYLAS_GRANT_ID = "g";
    process.env.LOKI_TEST_INBOX = "me@example.com";
    let sent: any;
    const f = (async (_u: string, init: any) => { sent = JSON.parse(init.body); return new Response(JSON.stringify({ data: { id: "m1" } }), { status: 200 }); }) as unknown as typeof fetch;
    const out = await sendTestEmail({ subject: "Hello", body: "b", recipientName: "Ada Lee" }, f);
    expect(sent.to).toEqual([{ email: "me@example.com" }]);
    expect(sent.subject).toBe("[Loki test → Ada Lee] Hello");
    expect(out).toEqual({ provider_id: "m1", sent_to: "me@example.com" });
  });
});
```

- [ ] **Step 2: Run to confirm failure**, **Step 3: Implement**

```ts
// src/providers/crustdata.ts
export interface Person { name: string; title: string | null; company: string | null; profile_url: string | null; headline: string | null; source: "crustdata" | "exa" }
export class ProviderError extends Error {
  constructor(public provider: string, message: string, public status?: number) { super(`${provider}: ${message}`); }
}

const CUR = "experience.employment_details.current";

export function buildPersonSearchBody(i: { domain?: string; companyName?: string; titles?: string[]; seniority?: string[]; limit?: number }) {
  const conditions: object[] = [];
  if (i.domain) conditions.push({ field: `${CUR}.company_website_domain`, type: "in", value: [i.domain] });
  else if (i.companyName) conditions.push({ field: `${CUR}.company_name`, type: "(.)", value: i.companyName });
  if (i.seniority?.length) conditions.push({ field: `${CUR}.seniority_level`, type: "in", value: i.seniority });
  if (i.titles?.length) {
    const t = i.titles.map((value) => ({ field: `${CUR}.title`, type: "(.)", value }));
    conditions.push(t.length === 1 ? t[0] : { op: "or", conditions: t });
  }
  return { filters: { op: "and", conditions }, limit: Math.min(i.limit ?? 8, 15), fields: ["basic_profile", "experience", "social_handles"] };
}

export function parsePersonSearchResponse(json: any): Person[] {
  return (json?.profiles ?? []).map((p: any) => ({
    name: p?.basic_profile?.name ?? "Unknown",
    title: p?.basic_profile?.current_title ?? null,
    company: p?.experience?.employment_details?.current?.[0]?.name ?? null,
    profile_url: p?.social_handles?.professional_network_identifier?.profile_url ?? null,
    headline: p?.basic_profile?.headline ?? null,
    source: "crustdata" as const,
  }));
}

export async function searchPeople(i: Parameters<typeof buildPersonSearchBody>[0], fetchImpl: typeof fetch = fetch): Promise<Person[]> {
  const base = process.env.CRUSTDATA_BASE_URL ?? "https://api.crustdata.com";
  const res = await fetchImpl(`${base}/person/search`, {
    method: "POST",
    headers: { Authorization: `Bearer ${process.env.CRUSTDATA_API_KEY}`, "x-api-version": "2025-11-01", "content-type": "application/json" },
    body: JSON.stringify(buildPersonSearchBody(i)),
    signal: AbortSignal.timeout(30000),
  });
  if (!res.ok) throw new ProviderError("crustdata", `HTTP ${res.status}`, res.status);
  return parsePersonSearchResponse(await res.json());
}
```

```ts
// src/providers/exa.ts
import { ProviderError, type Person } from "./crustdata";
export interface WebResult { title: string; url: string; excerpt: string; date: string | null }

async function post(body: object, fetchImpl: typeof fetch): Promise<any> {
  const res = await fetchImpl("https://api.exa.ai/search", {
    method: "POST",
    headers: { "x-api-key": process.env.EXA_API_KEY ?? "", "content-type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(30000),
  });
  if (!res.ok) throw new ProviderError("exa", `HTTP ${res.status}`, res.status);
  return res.json();
}

export async function webSearch(i: { query: string; freshnessDays?: number; numResults?: number }, fetchImpl: typeof fetch = fetch): Promise<WebResult[]> {
  const body: Record<string, unknown> = { query: i.query, numResults: Math.min(i.numResults ?? 5, 8), contents: { text: { maxCharacters: 400 } } };
  if (i.freshnessDays) body.startPublishedDate = new Date(Date.now() - i.freshnessDays * 864e5).toISOString();
  const json = await post(body, fetchImpl);
  return (json.results ?? []).map((r: any) => ({ title: r.title ?? r.url, url: r.url, excerpt: r.text ?? "", date: r.publishedDate ?? null }));
}

export async function peopleSearch(i: { query: string; numResults?: number }, fetchImpl: typeof fetch = fetch): Promise<Person[]> {
  const json = await post({ query: i.query, category: "people", numResults: Math.min(i.numResults ?? 5, 8) }, fetchImpl);
  return (json.results ?? []).map((r: any) => ({
    name: r.entities?.[0]?.properties?.name ?? r.title ?? "Unknown",
    title: null, company: null, profile_url: r.url ?? null, headline: (r.text ?? "").slice(0, 160) || null, source: "exa" as const,
  }));
}
```

```ts
// src/providers/nylas.ts
import { env } from "@/lib/env";
import { ProviderError } from "./crustdata";

export const emailTransportReady = () => !!(process.env.NYLAS_API_KEY && env.nylasGrant && env.testInbox);

export async function sendTestEmail(i: { subject: string; body: string; recipientName: string }, fetchImpl: typeof fetch = fetch): Promise<{ provider_id: string; sent_to: string }> {
  if (!emailTransportReady()) throw new ProviderError("nylas", "email transport is not configured");
  const to = env.testInbox;
  const res = await fetchImpl(`${env.nylasUri}/v3/grants/${env.nylasGrant}/messages/send`, {
    method: "POST",
    headers: { Authorization: `Bearer ${process.env.NYLAS_API_KEY}`, "content-type": "application/json" },
    body: JSON.stringify({ to: [{ email: to }], subject: `[Loki test → ${i.recipientName}] ${i.subject}`, body: i.body }),
    signal: AbortSignal.timeout(30000),
  });
  if (!res.ok) throw new ProviderError("nylas", `HTTP ${res.status}`, res.status);
  const json = await res.json();
  return { provider_id: json?.data?.id ?? "unknown", sent_to: to };
}
```

- [ ] **Step 4: Run tests, expect PASS.**

- [ ] **Step 5: `scripts/live-check.ts`** loads `.env`, runs one Crustdata search (`stripe.com`, Director/VP, "engineering", limit 3), one Exa search, prints counts only (no keys, no emails). Run `set -a; . ./.env; set +a; npx tsx scripts/live-check.ts`. Expected: `crustdata: 3 people`, `exa: N results`.

- [ ] **Step 6: Commit** (`feat: Crustdata, Exa, Nylas providers`)

---

### Task 4: Policy, rules extraction, prompt

**Files:**
- Create: `src/agent/policy.ts`, `src/agent/rules.ts`, `src/agent/prompt.ts`
- Test: `tests/policy.test.ts`, `tests/prompt.test.ts`

**Interfaces (Produces):**
```ts
// policy.ts
export type PolicyDecision = { kind: "allow" } | { kind: "needs_approval"; reason: string } | { kind: "human_task_only"; reason: string };
export function isExecutiveTitle(title: string | null | undefined): boolean;
export function evaluateSend(rules: Rules, i: { channel: "email" | "linkedin"; recipientTitle?: string | null; priorSendsToRecipient: number; isReplyToInbound: boolean }): PolicyDecision;
// rules.ts
export function normalizeRules(raw: unknown): Rules;                 // unknown/invalid -> DEFAULT_RULES (conservative)
export function extractRules(playbookText: string, invoke?: (prompt: string) => Promise<unknown>): Promise<Rules>;
export function describeRules(r: Rules): { key: keyof Rules; label: string; on: boolean }[];  // chips
// prompt.ts
export type RunInput =
  | { kind: "start" }
  | { kind: "seller_message"; text: string }
  | { kind: "heartbeat"; events: LokiEvent[] }
  | { kind: "follow_up"; note: string | null };
export function buildSystemPrompt(i: { mission: Mission; profile: Profile; memories: SellerMemory[]; unavailable: string[] }): string;
export function buildRunMessage(mission: Mission, input: RunInput): string;
```

- [ ] **Step 1: Failing tests**

```ts
// tests/policy.test.ts
import { describe, expect, it } from "vitest";
import { evaluateSend, isExecutiveTitle } from "@/agent/policy";
import { normalizeRules, extractRules, describeRules } from "@/agent/rules";
import { DEFAULT_RULES } from "@/store/seller";

const base = { channel: "email" as const, recipientTitle: "Staff Engineer", priorSendsToRecipient: 1, isReplyToInbound: false };

describe("evaluateSend", () => {
  it("requires approval for a first email", () => {
    expect(evaluateSend(DEFAULT_RULES, { ...base, priorSendsToRecipient: 0 }).kind).toBe("needs_approval");
  });
  it("allows a follow-up when first-email approval is satisfied and recipient is not an executive", () => {
    expect(evaluateSend(DEFAULT_RULES, base).kind).toBe("allow");
  });
  it("requires approval for executives even on follow-ups", () => {
    expect(evaluateSend(DEFAULT_RULES, { ...base, recipientTitle: "Chief Technology Officer" }).kind).toBe("needs_approval");
  });
  it("turns LinkedIn into a human task when rules say so", () => {
    expect(evaluateSend(DEFAULT_RULES, { ...base, channel: "linkedin" }).kind).toBe("human_task_only");
  });
  it("drafts replies for approval when draft_inbound_replies is on", () => {
    expect(evaluateSend(DEFAULT_RULES, { ...base, isReplyToInbound: true }).kind).toBe("needs_approval");
  });
  it("allows more autonomy when rules are relaxed", () => {
    const r = { ...DEFAULT_RULES, approve_first_email: false, approve_executives: false, draft_inbound_replies: false };
    expect(evaluateSend(r, { ...base, priorSendsToRecipient: 0, recipientTitle: "CTO" }).kind).toBe("allow");
  });
});

describe("isExecutiveTitle", () => {
  it.each([["CTO", true], ["Chief Architect", true], ["VP of Engineering", true], ["Vice President, Platform", true], ["Founder", true], ["Staff Engineer", false], ["Director of Engineering", false], [null, false]])("%s -> %s", (t, e) => {
    expect(isExecutiveTitle(t as string | null)).toBe(e);
  });
});

describe("rules", () => {
  it("falls back to conservative defaults on garbage", () => {
    expect(normalizeRules({ approve_first_email: "maybe" })).toEqual(DEFAULT_RULES);
    expect(normalizeRules(null)).toEqual(DEFAULT_RULES);
  });
  it("keeps valid rules", () => {
    const r = { ...DEFAULT_RULES, approve_first_email: false };
    expect(normalizeRules(r)).toEqual(r);
  });
  it("extractRules uses the model output and falls back when the model fails", async () => {
    expect((await extractRules("x", async () => ({ ...DEFAULT_RULES, approve_executives: false }))).approve_executives).toBe(false);
    expect(await extractRules("x", async () => { throw new Error("boom"); })).toEqual(DEFAULT_RULES);
  });
  it("describes rules as chips", () => {
    expect(describeRules(DEFAULT_RULES).map((c) => c.key)).toContain("linkedin_actions");
  });
});
```
```ts
// tests/prompt.test.ts
import { describe, expect, it } from "vitest";
import { buildRunMessage, buildSystemPrompt } from "@/agent/prompt";
import { DEFAULT_RULES } from "@/store/seller";

const mission = { id: "m", company: "Acme", domain: "acme.com", goal: "Break into Acme", status: "working", thread_id: "m", last_checked_at: null, next_check_at: null, follow_up_at: null, follow_up_note: null, summary: null, created_at: "" } as const;
const profile = { products_text: "We sell CodeFlow.", icp_text: "Series B dev tool buyers.", playbook_text: "Ask me before first emails.", rules: DEFAULT_RULES, updated_at: "" };

describe("buildSystemPrompt", () => {
  it("includes the seller's own words verbatim", () => {
    const p = buildSystemPrompt({ mission: mission as any, profile, memories: [], unavailable: [] });
    expect(p).toContain("We sell CodeFlow.");
    expect(p).toContain("Series B dev tool buyers.");
    expect(p).toContain("Ask me before first emails.");
  });
  it("lists saved preferences and unavailable tools", () => {
    const p = buildSystemPrompt({ mission: mission as any, profile, memories: [{ id: "1", scope: "future", kind: "strategy", text: "No executives first.", source_mission_id: null, created_at: "" }], unavailable: ["get_account_context"] });
    expect(p).toContain("No executives first.");
    expect(p).toContain("get_account_context");
  });
  it("states that DEMO events are staged", () => {
    expect(buildSystemPrompt({ mission: mission as any, profile, memories: [], unavailable: [] })).toMatch(/DEMO.*staged/i);
  });
});

describe("buildRunMessage", () => {
  it("flags demo events in a heartbeat message", () => {
    const m = buildRunMessage(mission as any, { kind: "heartbeat", events: [{ seq: 4, mission_id: "m", type: "signal.demo", payload: { summary: "Priya spoke about migrations", source_url: "https://x" }, is_demo: true, processed_at: null, created_at: "2026-10-18" }] });
    expect(m).toContain("[DEMO]");
    expect(m).toContain("Priya spoke about migrations");
  });
});
```

- [ ] **Step 2: Run to fail; Step 3: Implement**

```ts
// src/agent/policy.ts
import type { Rules } from "@/types";

export type PolicyDecision = { kind: "allow" } | { kind: "needs_approval"; reason: string } | { kind: "human_task_only"; reason: string };

const EXEC = /\b(chief|c[a-z]o|vp|svp|evp|vice president|president|founder|co-founder|owner|partner)\b/i;
export const isExecutiveTitle = (t: string | null | undefined) => !!t && EXEC.test(t);

export function evaluateSend(rules: Rules, i: { channel: "email" | "linkedin"; recipientTitle?: string | null; priorSendsToRecipient: number; isReplyToInbound: boolean }): PolicyDecision {
  if (i.channel === "linkedin" && rules.linkedin_actions === "human_task_only") return { kind: "human_task_only", reason: "Your playbook keeps LinkedIn actions with you." };
  if (i.isReplyToInbound && rules.draft_inbound_replies) return { kind: "needs_approval", reason: "Your playbook says to draft replies for you." };
  if (rules.approve_first_email && i.priorSendsToRecipient === 0) return { kind: "needs_approval", reason: "First message to this person needs your approval." };
  if (rules.approve_executives && isExecutiveTitle(i.recipientTitle)) return { kind: "needs_approval", reason: "Your playbook asks you to approve anything sent to executives." };
  return { kind: "allow" };
}
```
```ts
// src/agent/rules.ts
import { z } from "zod";
import { ChatAnthropic } from "@langchain/anthropic";
import { env } from "@/lib/env";
import { DEFAULT_RULES } from "@/store/seller";
import type { Rules } from "@/types";

const RulesSchema = z.object({
  approve_first_email: z.boolean(),
  approve_executives: z.boolean(),
  draft_inbound_replies: z.boolean(),
  linkedin_actions: z.enum(["human_task_only", "allowed"]),
});

export function normalizeRules(raw: unknown): Rules {
  const r = RulesSchema.safeParse(raw);
  return r.success ? r.data : DEFAULT_RULES;
}

const PROMPT = (text: string) => `Read this seller's playbook and set approval rules. Be conservative: if the playbook does not clearly allow something, require approval.
- approve_first_email: must the seller approve the first email to each person?
- approve_executives: must the seller approve contact with executives (C-level, VP, founders)?
- draft_inbound_replies: should replies to inbound messages be drafted for the seller instead of sent?
- linkedin_actions: "human_task_only" unless the playbook explicitly allows automating LinkedIn ("allowed").

Playbook:
"""
${text}
"""`;

async function defaultInvoke(prompt: string): Promise<unknown> {
  const model = new ChatAnthropic({ model: env.ruleModel, temperature: 0 }).withStructuredOutput(RulesSchema);
  return model.invoke(prompt);
}

export async function extractRules(playbookText: string, invoke: (p: string) => Promise<unknown> = defaultInvoke): Promise<Rules> {
  try {
    return normalizeRules(await invoke(PROMPT(playbookText)));
  } catch {
    return DEFAULT_RULES;
  }
}

export function describeRules(r: Rules): { key: keyof Rules; label: string; on: boolean }[] {
  return [
    { key: "approve_first_email", label: "You approve first emails", on: r.approve_first_email },
    { key: "approve_executives", label: "You approve executive outreach", on: r.approve_executives },
    { key: "draft_inbound_replies", label: "Replies are drafted for you", on: r.draft_inbound_replies },
    { key: "linkedin_actions", label: "LinkedIn stays with you", on: r.linkedin_actions === "human_task_only" },
  ];
}
```
```ts
// src/agent/prompt.ts
import type { LokiEvent, Mission, Profile, SellerMemory } from "@/types";

export type RunInput =
  | { kind: "start" }
  | { kind: "seller_message"; text: string }
  | { kind: "heartbeat"; events: LokiEvent[] }
  | { kind: "follow_up"; note: string | null };

export function buildSystemPrompt(i: { mission: Mission; profile: Profile; memories: SellerMemory[]; unavailable: string[] }): string {
  const { mission, profile, memories, unavailable } = i;
  const r = profile.rules;
  return `You are Loki, an account relationship agent working for one seller. Your goal on this mission: ${mission.goal}

# The seller, in their own words (read this before anything else)
## Products and solutions
${profile.products_text}

## Ideal customer profile
${profile.icp_text}

## Playbook
${profile.playbook_text}

# Approval rules (enforced by code; you cannot bypass them)
- First email to each person needs the seller's approval: ${r.approve_first_email}
- Executive outreach needs the seller's approval: ${r.approve_executives}
- Replies to inbound messages are drafted for the seller: ${r.draft_inbound_replies}
- LinkedIn actions: ${r.linkedin_actions === "human_task_only" ? "never automate; create a human task with the post link and suggested copy" : "allowed"}
When an action needs approval, call the tool anyway. The system pauses and asks the seller.

# Saved preferences from the seller
${memories.length ? memories.map((m) => `- ${m.text}`).join("\n") : "- none yet"}
Follow these. When one changes what you do, say so in the tool call's "why".

# How you work
- Think in buying roles, not just titles: potential champion, economic buyer, technical evaluator, business user, executive sponsor, influencer. A role match is a hypothesis, never a fact. Never present inferred pain as fact.
- Record every person you consider with save_account_finding, including evidence with source URLs and your confidence. Record missing roles (is_missing_role true) when a likely role has no person yet.
- Use priority 1 (approach first) to 5 (hold). Update priorities when evidence changes.
- Keep an up-to-date plan with set_plan. Call it after your first research and again whenever new information changes the plan.
- Every tool call needs a short "why" a seller can read. Call one side-effecting tool at a time.
- Do not act just because a tool exists. If nothing useful can be done, say so and call finish_run.
- End every run by calling finish_run with the state: awaiting_seller, awaiting_signal, scheduled (with check_back_in_minutes), or milestone.
- You have file tools and a task tool from your framework. Do not use them.

# Honesty
- "Contacted", "replied", "meeting held" and "advocate" are different. Never claim a relationship exists because a message was sent.
- Events marked [DEMO] are staged for a demonstration. Say they are staged signals. Never call them live news.
- Never say something was sent unless send_message returned status "executed".
${unavailable.length ? `\n# Unavailable tools (do not claim to use them)\n${unavailable.map((u) => `- ${u}`).join("\n")}` : ""}
`;
}

export function buildRunMessage(mission: Mission, input: RunInput): string {
  switch (input.kind) {
    case "start":
      return `New mission: ${mission.goal}. The target account is ${mission.company}${mission.domain ? ` (${mission.domain})` : ""}. Research the buying group, record hypotheses with evidence, set your plan, and take the most useful next step.`;
    case "seller_message":
      return `The seller says: ${input.text}`;
    case "follow_up":
      return `You asked to be woken for a follow-up${input.note ? `: ${input.note}` : ""}. Check what changed and decide the next step.`;
    case "heartbeat":
      return `Heartbeat wake-up. New events since your last run:\n${input.events
        .map((e) => `- ${e.is_demo ? "[DEMO] " : ""}${e.type}: ${JSON.stringify(e.payload)}`)
        .join("\n")}\nUpdate the buying-group picture, revise your plan with set_plan, and take the next step if one is warranted.`;
  }
}
```

- [ ] **Step 4: Run tests, expect PASS. Step 5: Commit** (`feat: policy gate, rule extraction, prompt builder`)

---

### Task 5: Tools

**Files:**
- Create: `src/agent/tools.ts`
- Test: `tests/tools.test.ts`

Task 1's findings (tool call id source, interrupt payload handling) override anything below that conflicts.

**Interfaces (Produces):**
```ts
export interface Providers {
  searchPeople: typeof import("@/providers/crustdata").searchPeople;
  peopleSearch: typeof import("@/providers/exa").peopleSearch;
  webSearch: typeof import("@/providers/exa").webSearch;
  sendTestEmail: typeof import("@/providers/nylas").sendTestEmail;
  emailTransportReady: () => boolean;
}
export const realProviders: Providers;
export interface ToolContext { missionId: string; triggerEventId: number | null; providers: Providers; state: { finish?: { state: string; summary: string; checkBackMinutes?: number } } }
export const UNAVAILABLE_TOOLS: string[]; // ["get_account_context", "create_outreach"]
export function buildTools(ctx: ToolContext): StructuredTool[];
// Pure handlers exported for tests:
export function runTool(ctx: ToolContext, name: string, toolCallId: string, args: any): Promise<unknown>; // handler dispatch used by every tool wrapper
```
Event payloads emitted (consumed by the client reducer in Task 9):
`tool.call {actionId, tool, why, args}`, `tool.result {actionId, tool, status, summary, sources?}`, `stakeholder.updated {stakeholder}`, `task.created {task}`, `plan.updated {plan}`, `memory.saved {memory}`.
Interrupt payloads (thrown via LangGraph `interrupt`): `{ kind: "approval", actionId, tool: "send_message", summary, draft: { recipient_name, recipient_title, channel, subject, body }, reason }` and `{ kind: "scope", text }`. Resume values: `{ decision: "approve"|"reject"|"defer", edits?: { subject?: string; body?: string } }` and `{ scope: "account"|"future" }`.

- [ ] **Step 1: Failing tests (`tests/tools.test.ts`)** — use a fake `Providers`, set `LOKI_DB_PATH=":memory:"`, and call `runTool` directly. Cases (write them in full):
  1. `find_people` returns Crustdata people and writes `tool.call` + `tool.result` events (status `executed`).
  2. `find_people` falls back to Exa people when Crustdata throws `ProviderError`, and says so in the summary.
  3. `find_people` when both fail returns `{ status: "failed" }`, the action row is `failed`, and no throw escapes (Review Focus 5).
  4. `web_search` Exa 402 returns failed status, never a result list (Review Focus 5).
  5. `save_account_finding` upserts a stakeholder, emits `stakeholder.updated`, and refuses any `relationship_status` other than `identified` (the schema has no such field; assert the stored status is `identified`).
  6. `send_message` with `channel: "linkedin"` under default rules creates a human task, returns `status: "handed_off"`, and does not call `sendTestEmail`.
  7. `send_message` when `emailTransportReady()` is false and policy allows creates a human task fallback and never reports `executed`.
  8. `send_message` with policy `allow` (prior executed send, non-exec) calls `sendTestEmail`, returns `executed`, and moves the stakeholder to `contacted`.
  9. `create_human_task` stores a task and emits `task.created`.
  10. `set_plan` inserts a plan with `trigger_event_id` from the context.
  11. `finish_run` records into `ctx.state.finish`.
  12. `get_account_context` and `create_outreach` return `{ status: "unavailable" }` and never touch providers.
  The interrupt paths (`needs_approval`, scope question) are tested in Task 6 with the scripted model, because `interrupt()` needs a running graph.

- [ ] **Step 2: Implement `src/agent/tools.ts`**

Implementation outline with the exact behaviors (write the code in full):

```ts
import { tool } from "@langchain/core/tools";
import { interrupt, isGraphInterrupt } from "@langchain/langgraph";
import { z } from "zod";
// imports: providers, stores, policy, env

export const UNAVAILABLE_TOOLS = ["get_account_context", "create_outreach"];

const why = z.string().min(3).describe("One short sentence a seller can read: why you are doing this.");

const schemas = {
  web_search: z.object({ query: z.string(), freshness_days: z.number().int().positive().optional(), why }),
  find_people: z.object({
    company_domain: z.string().optional().describe("e.g. stripe.com, if known"),
    roles_sought: z.array(z.string()).describe("Buying roles you are trying to fill"),
    titles: z.array(z.string()).describe("Title keywords, e.g. ['engineering','platform']"),
    seniority: z.array(z.enum(["CXO", "Vice President", "Director", "Experienced Manager", "Senior"])).optional(),
    limit: z.number().int().min(1).max(10).optional(), why }),
  check_account_signals: z.object({ why }),
  create_human_task: z.object({ person: z.string(), action: z.string(), url: z.string().optional(), suggested_copy: z.string().optional(), why }),
  send_message: z.object({ recipient_name: z.string(), recipient_title: z.string().optional(), channel: z.enum(["email", "linkedin"]), subject: z.string(), body: z.string(), is_reply_to_inbound: z.boolean().optional(), why }),
  save_account_finding: z.object({
    name: z.string(), title: z.string().optional(), role_hypothesis: z.string().describe("e.g. potential_champion, economic_buyer, technical_evaluator, business_user, executive_sponsor, influencer, blocker"),
    evidence: z.array(z.object({ claim: z.string(), source_url: z.string().optional() })),
    confidence: z.enum(["low", "medium", "high"]), priority: z.number().int().min(1).max(5),
    is_missing_role: z.boolean().optional().describe("true when the role is likely relevant but no person is identified; put the role name in role_hypothesis and 'Not found yet' in name"),
    profile_url: z.string().optional(), rationale: z.string().optional(), why }),
  save_seller_preference: z.object({ text: z.string().describe("The seller's correction, in their words"), why }),
  set_plan: z.object({ headline: z.string(), steps: z.array(z.object({ text: z.string(), status: z.enum(["next", "queued", "done", "held"]) })), reason: z.string().describe("What changed and why the plan is this"), why: why.optional() }),
  finish_run: z.object({ state: z.enum(["awaiting_seller", "awaiting_signal", "scheduled", "milestone"]), summary: z.string(), check_back_in_minutes: z.number().int().positive().optional() }),
  get_account_context: z.object({}),
  create_outreach: z.object({}),
};
```

`runTool(ctx, name, toolCallId, args)` behaviors:
- Look up or create the action row with `upsertAction({ mission_id, tool_call_id, tool: name, arguments: args, why: args.why ?? "", status: "planned" })`. Only when `created` is true, emit `tool.call {actionId, tool, why, args}`.
- Dispatch to the handler. Wrap in `try/catch`: if `isGraphInterrupt(e)` rethrow; otherwise `updateAction(action.id, { status: "failed", result: { error } })`, emit `tool.result {status: "failed", summary: message}`, return `{ status: "failed", error: message }`.
- On success `updateAction` to `executed` (or `failed`/`handed_off` per handler result; store `handed_off` results as `executed` status with `result.status = "handed_off"`), emit `tool.result`.
- Handlers:
  - `web_search`: `providers.webSearch`; summary `"N results"`; sources = results.
  - `find_people`: try `providers.searchPeople({ domain, companyName: mission.company, titles, seniority, limit })`; on `ProviderError` or zero results try `providers.peopleSearch({ query: \`${titles.join(" ")} at ${mission.company}\` })`; summary names the source used; if both fail return failed with both messages.
  - `check_account_signals`: return unprocessed `signal.demo`/`reply.demo` events for the mission (`is_demo: true`), plus Exa news (`webSearch` freshness 30 days, query `${company} announcement OR hiring OR launch`) only when `env.liveSignals`. Do not mark anything processed (the heartbeat does).
  - `create_human_task`: `createHumanTask`, emit `task.created {task}`.
  - `send_message`: compute `priorSends = countExecutedSends(...)`; `decision = evaluateSend(rules, {...})` where `rules = getProfile().rules`. `human_task_only` → create a human task (action: "Send on LinkedIn", suggested_copy: body) → return `{ status: "handed_off", task_id }`. `needs_approval` → set action status `awaiting_approval`, then `const decision = interrupt({ kind: "approval", actionId, tool: "send_message", summary: \`Email to ${recipient_name}\`, draft, reason })`. On resume: `reject` → action status `failed`, result `{ rejected: true }`, return `{ status: "rejected_by_seller" }`; `defer` → status `paused`, return `{ status: "deferred" }`; `approve` → apply `edits` to subject/body, set status `approved`, continue. After approval or `allow`: if `!providers.emailTransportReady()` → create human task "Send this email" with the draft and return `{ status: "handed_off", reason: "email transport not configured" }`. Else `providers.sendTestEmail(...)`, then find the stakeholder by name and `setRelationshipStatus(id, "contacted")` (ignore the error if already `contacted` or beyond), emit `stakeholder.updated`, return `{ status: "executed", sent_to_test_inbox: ... }`.
  - `save_account_finding`: `upsertStakeholder({ ..., relationship_status: "identified", is_missing_role: !!is_missing_role, ... })`. When the person already exists, keep their current relationship status (the upsert update path does not touch it). Emit `stakeholder.updated {stakeholder}`.
  - `save_seller_preference`: `const { scope } = interrupt({ kind: "scope", text })`; `addMemory({ scope, kind: "strategy", text, source_mission_id: missionId })`; emit `memory.saved`; return `{ saved: true, scope }`.
  - `set_plan`: `insertPlan({ mission_id, headline, steps, reason, trigger_event_id: ctx.triggerEventId })`, emit `plan.updated {plan}`.
  - `finish_run`: `ctx.state.finish = {...}`; return `{ ok: true }`.
  - `get_account_context`, `create_outreach`: return `{ status: "unavailable", reason: "Not connected in this demo." }`.
- `buildTools(ctx)` maps every key in `schemas` to `tool(async (args, config) => JSON.stringify(await runTool(ctx, name, config?.toolCall?.id ?? hashFallback(name, args), args)), { name, description, schema })`. Descriptions: one honest sentence each; for the two unavailable tools say "Currently unavailable."

Because `interrupt()` re-runs the tool body from the top on resume, everything before `interrupt()` in a handler must be idempotent: `upsertAction` is keyed on `tool_call_id`, and `tool.call` is only emitted when `created`. Keep `human_task` creation after the interrupt only.

- [ ] **Step 3: Run tests, expect PASS. Step 4: Commit** (`feat: agent tools with provider-failure handling`)

---

### Task 6: Agent, runner, resume

**Files:**
- Create: `src/agent/agent.ts`, `src/agent/runner.ts`
- Test: `tests/runner.test.ts`

**Interfaces (Produces):**
```ts
// agent.ts
export function getCheckpointer(): SqliteSaver; // global singleton on env.checkpointPath
export function createMissionAgent(i: { model: BaseLanguageModel | string; tools: StructuredTool[]; systemPrompt: string }): ReturnType<typeof createDeepAgent>;
// runner.ts
export interface RunDeps { model: () => BaseLanguageModel | string; providers: Providers }
export function defaultRunDeps(): RunDeps;
export type RunOutcome = { state: MissionStatus; pending: { id: string; value: any }[]; skipped?: "already_running" };
export function runMission(missionId: string, input: RunInput, deps?: RunDeps): Promise<RunOutcome>;
export function resolveInterrupts(missionId: string, resolutions: Record<string, unknown>, deps?: RunDeps): Promise<RunOutcome>; // resume with a map keyed by LangGraph interrupt id
export function isRunning(missionId: string): boolean;
```

Behavior of `runMission`:
1. If `isRunning` (global `Set`), return `{ skipped: "already_running" }` without side effects (Review Focus 2).
2. Load mission, profile, memories; build `ToolContext` (`triggerEventId` = first event seq for heartbeat inputs, else null); emit one `memory.loaded {text}` event per memory with `scope === "future"` at run start (UI wording: "Applying your preference: …").
3. `updateMission(status: "working")`, emit `run.started {kind}`; for `seller_message` also emit `seller.message {text}` first.
4. Build the agent (`buildSystemPrompt` fresh each run, so profile edits apply) and stream with `streamMode: "values"`, `recursionLimit: 14`, `thread_id = mission.thread_id`. Emit `agent.message {text}` for each new AI message with non-empty text (track emitted message ids in a local `Set`; skip messages whose only content is tool calls).
5. Catch `GraphRecursionError` → emit `run.ended {state: "awaiting_signal", note: "step limit reached"}`. Catch any other error → emit `run.failed {message}`, set status `awaiting_seller`.
6. After the stream, read `agent.getState(config)`; collect pending interrupts `{ id, value }`. For each, emit `approval.requested {interruptId, ...value}` when `value.kind === "approval"` or `scope.requested {interruptId, text}` when `value.kind === "scope"`.
7. Final state: pending → `awaiting_seller`; else `ctx.state.finish` mapped (`scheduled` sets `follow_up_at = now + minutes`, `follow_up_note = summary`); default `awaiting_signal`. Persist `status`, `summary`, `last_checked_at = now`, `next_check_at = now + env.heartbeatSeconds` (also for `awaiting_seller`, so a pending approval is never silently dropped). Emit `run.ended {state, summary}`.
8. Always release the lock in `finally`.

`resolveInterrupts` builds `new Command({ resume: resolutions })`, runs the same pipeline (steps 2–8, `run.started {kind: "resume"}`), and emits `approval.resolved {interruptId, decision}` / `scope.resolved {interruptId, scope}` per resolution before resuming. If Task 1 showed that `interrupt.id` is absent, accept a single value and resume with it directly instead of a map.

- [ ] **Step 1: Failing tests (`tests/runner.test.ts`)** using `ScriptedModel` and fake providers (`LOKI_DB_PATH=":memory:"`, `LOKI_CHECKPOINT_PATH=":memory:"` isolated per test via a unique path or reset):
  1. Start run: scripted model calls `save_account_finding`, `set_plan`, `finish_run`. Assert stakeholder row, plan row, status `awaiting_signal`, events include `run.started`, `tool.call`, `tool.result`, `plan.updated`, `run.ended`.
  2. Approval pause: scripted model calls `send_message` (email, first send). Run ends with `awaiting_seller`, one pending interrupt, an `approval.requested` event, the action row `awaiting_approval`, and `sendTestEmail` **not** called.
  3. Approve and resume: `resolveInterrupts(id, { [interruptId]: { decision: "approve" } })` calls `sendTestEmail` once, action `executed`, stakeholder `contacted`, `approval.resolved` event present.
  4. Reject: resume with `reject` → `sendTestEmail` never called, action `failed`.
  5. Scope question: scripted model calls `save_seller_preference`; run pauses with `scope.requested`; resuming with `{ scope: "future" }` stores a `future` memory.
  6. Restart persistence (Review Focus 4): after step 2, `resetDbForTests()` is not called, but a brand-new `runMission`-level agent instance (fresh `createMissionAgent`, same checkpointer file path) still sees the pending interrupt via `getState`. Use a temp file path under `os.tmpdir()` for the checkpointer in this test.
  7. Concurrency (Review Focus 2): two `runMission` calls started together for one mission; the second returns `skipped: "already_running"` and the scripted model is invoked only for the first.
  8. Provider failure end to end (Review Focus 5): scripted model calls `find_people` with providers that throw; the run still ends cleanly, the action is `failed`, and no stakeholder is created.

- [ ] **Step 2: Implement `agent.ts`**

```ts
import { createDeepAgent } from "deepagents";
import { SqliteSaver } from "@langchain/langgraph-checkpoint-sqlite";
import fs from "node:fs";
import path from "node:path";
import { env } from "@/lib/env";

const g = globalThis as unknown as { __lokiSaver?: SqliteSaver };

export function getCheckpointer(): SqliteSaver {
  if (!g.__lokiSaver) {
    if (env.checkpointPath !== ":memory:") fs.mkdirSync(path.dirname(env.checkpointPath), { recursive: true });
    g.__lokiSaver = SqliteSaver.fromConnString(env.checkpointPath);
  }
  return g.__lokiSaver;
}

export function createMissionAgent(i: { model: any; tools: any[]; systemPrompt: string }) {
  return createDeepAgent({ model: i.model, tools: i.tools, systemPrompt: i.systemPrompt, checkpointer: getCheckpointer() });
}
```
(Adjust per Task 1 findings. In tests, point `LOKI_CHECKPOINT_PATH` at a temp file and clear `globalThis.__lokiSaver` between tests.)

- [ ] **Step 3: Implement `runner.ts`** following the behavior list above, using `Command` from `@langchain/langgraph`, `GraphRecursionError` detection by `e?.name === "GraphRecursionError"`, and `defaultRunDeps()` returning `{ model: () => new ChatAnthropic({ model: env.model, temperature: 0.2, maxTokens: 4096 }), providers: realProviders }`.

- [ ] **Step 4: Run tests, expect PASS. Step 5: Commit** (`feat: mission runner with approval pause and resume`)

---

### Task 7: Heartbeat and demo fixtures

**Files:**
- Create: `src/heartbeat/tick.ts`, `src/heartbeat/start.ts`, `src/demo/fixtures.ts`, `instrumentation.ts`
- Test: `tests/heartbeat.test.ts`

**Interfaces (Produces):**
```ts
// tick.ts
export interface TickDeps { run: typeof runMission; now: () => Date }
export interface TickReport { missionId: string; outcome: "checked_nothing_new" | "resumed" | "skipped_running"; eventSeqs: number[] }
export function tick(opts?: { missionId?: string }, deps?: TickDeps): Promise<TickReport[]>;
// start.ts
export function startHeartbeat(): void; // idempotent via globalThis.__lokiHeartbeat
// fixtures.ts
export function stagedSignal(company: string): { summary: string; source_url: string; observed_at: string; person: string; label: "DEMO" };
export function stagedReply(person: string): { from: string; text: string; label: "DEMO" };
```

Behavior of `tick`:
- Targets: the given mission, or `listDueMissions(now)`. For an explicit `missionId` ("Wake now") the mission is checked regardless of `next_check_at` (but not if `working`/running).
- For each mission: if `isRunning(id)` → report `skipped_running`, do nothing else (Review Focus 2).
- Gather `listUnprocessedEvents(id, ["signal.demo", "reply.demo"])`. Also due follow-up (`follow_up_at <= now`).
- None → `updateMission({ last_checked_at: now, next_check_at: now + interval })`, `appendEvent("heartbeat.checked", { note: "Checked. Nothing new." })`, report `checked_nothing_new`. **No call to `run`.**
- Found: if any `reply.demo`, call `pauseOpenActions(id)` and emit `actions.paused {count}` first; `markEventsProcessed`; clear `follow_up_*`; call `run(id, { kind: "heartbeat", events })` (or `follow_up` if only the follow-up is due); report `resumed`.
- `start.ts`: `if (globalThis.__lokiHeartbeat) return; globalThis.__lokiHeartbeat = setInterval(...)` calling `tick()` with an in-flight boolean so a slow tick is never re-entered. `unref()` the timer is not needed under `next start`.
- `instrumentation.ts`: `export async function register() { if (process.env.NEXT_RUNTIME === "nodejs") { const { startHeartbeat } = await import("./src/heartbeat/start"); startHeartbeat(); } }`.
- Fixtures: realistic and clearly labeled. `stagedSignal(company)` returns a summary like `"<Person>, an engineering leader at <company>, spoke publicly about a platform migration relevant to developer productivity."` with a plausible `source_url` on a conference site domain, `observed_at` = now, `label: "DEMO"`. Keep the person generic (`"a senior engineering leader"`) unless the mission already has a stakeholder with priority ≥ 3, in which case the demo endpoint (Task 8) names that stakeholder, so the replan visibly moves a known node.

- [ ] **Step 1: Failing tests** with a fake `run` (a `vi.fn`) and `LOKI_DB_PATH=":memory:"`:
  1. Due mission with nothing new → `run` not called, `last_checked_at` and `next_check_at` advanced, a `heartbeat.checked` event exists.
  2. Unprocessed `signal.demo` → `run` called once with `{ kind: "heartbeat" }` and that event; the event is marked processed; a second tick does not run again (no repeated prompt).
  3. `reply.demo` pauses an open `awaiting_approval` action to `paused` before `run` is called.
  4. `isRunning` true → `skipped_running`, `run` not called.
  5. Explicit `missionId` wakes a mission whose `next_check_at` is in the future.
  6. Two concurrent `tick()` calls with one pending signal call `run` exactly once.
- [ ] **Step 2: Implement; Step 3: tests pass; Step 4: Commit** (`feat: heartbeat tick, staged fixtures`)

---

### Task 8: API routes

**Files:** all `app/api/**/route.ts` listed in File Structure. Shared helpers in `src/lib/http.ts` (`json(data, status)`, `readBody<T>(req, zodSchema)` returning 400 with `{ error }` on invalid input).
- Test: `tests/api.test.ts` (import route handlers and call them with `new Request(...)`; `LOKI_DB_PATH=":memory:"`; mock `runMission` and `extractRules` with `vi.mock`)

**Interfaces (Produces):**

| Route | Behavior |
|---|---|
| `GET /api/profile` | `{ products_text, icp_text, playbook_text, rules, chips }` |
| `PUT /api/profile` | Body `{ products_text, icp_text, playbook_text, rules? }`. If `rules` omitted, extract from playbook. Always `saveProfile`. Returns profile + chips. |
| `POST /api/profile/extract` | Body `{ playbook_text }` → `{ rules, chips }` (used by the page to show chips after a pause in typing, without saving) |
| `POST /api/missions` | Body `{ company }`. 400 `{ error: "company_required" }` if blank after trim; 409 `{ error: "profile_empty" }` if `profileIsEmpty`. Creates mission (goal `Break into ${company}`), starts `void runMission(id, {kind:"start"})`, returns the mission. |
| `GET /api/missions` | list |
| `GET /api/missions/[id]` | `{ mission, stakeholders, tasks, pendingInterrupts: [{ interruptId, ...payload }], plans: { current, previous }, lastSeq }` (`pendingInterrupts` derived from the saved `approval.requested`/`scope.requested` events that have no later `approval.resolved`/`scope.resolved` with the same `interruptId`) |
| `POST /api/missions/[id]/messages` | Body `{ text }` (400 if blank) → `void runMission(id, {kind:"seller_message", text})`, 202 |
| `GET /api/missions/[id]/events` | SSE. `Last-Event-ID` header or `?after=` → replay `listEventsAfter`, then live via `subscribe`; keepalive comment every 15s; cleans up on `req.signal` abort. Each message: `id: <seq>\nevent: loki\ndata: <json>\n\n`. |
| `POST /api/missions/[id]/resolve` | Body `{ resolutions: Record<interruptId, value> }` → `void resolveInterrupts(...)`, 202 |
| `POST /api/missions/[id]/wake` | `await tick({ missionId })` → returns reports |
| `POST /api/tasks/[id]/resolve` | Body `{ status: "done"|"dismissed"|"deferred" }` → `setHumanTaskStatus`, emit `task.updated {task}` |
| `PATCH /api/stakeholders/[id]` | Body `{ relationship_status }` → `setRelationshipStatus` (400 on illegal jump), emit `stakeholder.updated` |
| `POST /api/heartbeat/tick` | `await tick()` |
| `POST /api/demo/signal/[missionId]` | Inserts `signal.demo` with `is_demo`, using `stagedSignal(company)` naming an existing stakeholder with the lowest-urgency priority when present; returns the event |
| `POST /api/demo/reply/[missionId]` | Inserts `reply.demo` for the most recently contacted stakeholder (400 if none contacted); sets that stakeholder `replied` and emits `stakeholder.updated`; returns the event |
| `POST /api/demo/reset` | Deletes all missions, events, stakeholders, actions, tasks, plans and checkpoints; keeps the profile and memories; returns `{ ok: true }` |

Next 16 handler shape: `export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) { const { id } = await ctx.params; ... }`. SSE route sets `export const dynamic = "force-dynamic"; export const runtime = "nodejs";`.

- [ ] **Step 1: Failing tests** — one per Review Focus item that lives here, plus the happy paths:
  1. `POST /api/missions` with `"   "` → 400; with an empty profile → 409 and `runMission` not called (Review Focus 1).
  2. `POST /api/missions` with a valid profile → mission created and `runMission` called once with `{ kind: "start" }`.
  3. `PUT /api/profile` saves text exactly as typed (including newlines and unicode) and returns chips.
  4. SSE route: append three events, request with `Last-Event-ID: <seq of first>`, read the stream body for the replay frames, assert exactly the second and third seqs appear once each, in order (Review Focus 3).
  5. `GET /api/missions/[id]` lists a pending interrupt until an `approval.resolved` event for it exists.
  6. `PATCH /api/stakeholders/[id]` rejects `identified → confirmed_advocate` with 400.
  7. `POST /api/demo/reply/[missionId]` returns 400 when nobody has been contacted.
- [ ] **Step 2: Implement routes; Step 3: tests pass; Step 4: `npx tsc --noEmit`; Step 5: Commit** (`feat: API routes and SSE`)

---

### Task 9: Client state — event reducer and constellation layout

**Files:**
- Create: `src/lib/mission-state.ts`, `src/lib/constellation-layout.ts`, `src/lib/use-mission.ts`
- Test: `tests/mission-state.test.ts`, `tests/layout.test.ts`

**Interfaces (Produces):**
```ts
// mission-state.ts
export interface FeedItem { key: string; seq: number; kind: "agent" | "tool" | "signal" | "reply" | "system" | "seller" | "memory" | "task"; title: string; detail?: string; status?: "running" | "executed" | "failed" | "handed_off" | "unavailable"; isDemo?: boolean; sources?: { title: string; url: string }[] }
export interface MissionView {
  mission: Mission | null; stakeholders: Record<string, Stakeholder>; feed: FeedItem[]; tasks: Record<string, HumanTask>;
  pending: Record<string, { interruptId: string; payload: any }>; plans: { current: Plan | null; previous: Plan | null };
  status: MissionStatus; lastSeq: number; replan: { stakeholderId: string | null; at: number } | null;
}
export function initialView(snapshot: ApiMissionSnapshot): MissionView;
export function applyEvent(view: MissionView, ev: LokiEvent): MissionView; // pure; ignores ev.seq <= view.lastSeq (dedupe on reconnect)
// constellation-layout.ts
export const ROLE_SECTORS: Record<string, number>;       // role_hypothesis -> centre angle in degrees
export function layoutNodes(stakeholders: Stakeholder[], size: { width: number; height: number }): { id: string; x: number; y: number; prevX: number | null; prevY: number | null; angle: number; radius: number }[];
// use-mission.ts
export function useMission(missionId: string): { view: MissionView | null; connected: boolean; send: (text: string) => Promise<void>; resolve: (interruptId: string, value: unknown) => Promise<void>; wake: () => Promise<void> };
```

Reducer behaviors: `tool.call` adds a running feed row keyed by `actionId`; `tool.result` updates it in place; `stakeholder.updated` upserts; `plan.updated` shifts `current` into `previous` and sets `replan` when `trigger_event_id` is non-null (the before/after panel opens from this); `approval.requested`/`scope.requested` add to `pending`; `approval.resolved`/`scope.resolved` remove; `run.started` → status `working`; `run.ended` sets status from payload; `signal.demo`/`reply.demo` add feed rows with `isDemo: true`; `heartbeat.checked`, `memory.loaded` ("Applying your preference: …"), `task.created/updated`, `agent.message` (kind `agent`) and `seller.message` map to feed rows. Dedupe by `seq`.

Layout behaviors: angle = sector centre for the role (`potential_champion` 300°, `economic_buyer` 60°, `technical_evaluator` 180°, `business_user` 240°, `executive_sponsor` 20°, `influencer` 120°, `blocker` 0°... define the full table in code, unknown roles hash to a stable angle) plus a deterministic offset from a hash of the stakeholder id within ±14° so nodes in the same sector fan out; radius = `0.28 + (priority - 1) * 0.14` of `min(width, height) / 2`; missing roles sit at radius `0.92` (the rim). `prevX/prevY` come from `prev_priority` at the same angle (for the ghost trail). Pure and deterministic.

- [ ] **Step 1: Failing tests**
  - Reducer: dedupes a replayed seq; `tool.call` then `tool.result` yields a single feed row whose status changes; `stakeholder.updated` upserts; two `plan.updated` events (second with a trigger) fill `current`/`previous` and set `replan`; `approval.requested` then `approval.resolved` empties `pending`; a `run.ended` sets status.
  - Layout: same input twice gives identical output; priority 1 is closer to the centre than priority 5; no two nodes in a 10-person fixture are closer than 36px at 640×640; a missing role sits at the rim; `prevX` is set only when `prev_priority` differs.
- [ ] **Step 2: Implement; Step 3: tests pass; Step 4: Commit** (`feat: mission view reducer and constellation layout`)

`useMission` (not unit tested; exercised in Task 12): fetches `GET /api/missions/[id]` for the snapshot, builds `initialView`, then opens `EventSource(\`/api/missions/${id}/events?after=${lastSeq}\`)` and applies each `loki` event through `applyEvent`. `send` POSTs `/messages`; `resolve` POSTs `/resolve` with `{ resolutions: { [interruptId]: value } }`; `wake` POSTs `/wake`.

---

### Task 10: Design foundation

**Files:**
- Modify: `app/globals.css`, `app/layout.tsx`
- Create: `src/components/ui/Bezel.tsx`, `src/components/ui/PillButton.tsx`, `src/components/ui/Chip.tsx`, `src/components/ui/Shell.tsx` (page frame and floating nav pill), `src/lib/motion.ts`

Read `.claude/skills/frontend-design/SKILL.md`, `.claude/skills/high-end-visual-design/SKILL.md` and `.claude/skills/design-motion-principles/` (SKILL.md, references/creation-gotchas.md, references/accessibility.md) before writing this task, and follow the plan-then-review process from frontend-design: write the token plan (below is the starting point), check it against the brief, revise anything generic, then build.

Deliverables:
- `globals.css`: Tailwind v4 `@theme` tokens for ink, dusk, hypothesis, confirmed, signal, blocker, text colors, radii (outer `2rem`, inner `calc(2rem - 0.375rem)`), the `--ease-loki: cubic-bezier(0.32,0.72,0,1)` curve, serif/sans font vars. Page background: ink with two large low-contrast radial lights (static, no animation). Selection color, focus-visible ring in hypothesis color, `@media (prefers-reduced-motion: reduce)` setting transitions/animations to near-zero.
- `Bezel`: double-bezel card, outer shell (`p-1.5`, hairline ring `white/10`, `bg-white/[0.04]`) and inner core (`bg-dusk`, inset top highlight). Props: `className`, `children`, `as?`.
- `PillButton`: full pill, optional trailing icon inside its own circular well that nudges diagonally on hover and the whole button scales to `0.98` on press (`transform` only). Variants: `primary` (signal amber text on dusk? choose: filled periwinkle), `quiet`, `danger`.
- `Chip`: rule chip with an on/off dot and `layout`-animated entry via `motion`.
- `Shell`: floating glass nav pill at the top (Start, Playbook, Missions), `backdrop-blur` on this fixed element only. Content container max width with generous spacing.
- `src/lib/motion.ts`: exports `EASE = [0.32, 0.72, 0, 1] as const`, `SPRING_NODE = { type: "spring", stiffness: 260, damping: 24 }`, `SPRING_SOFT = { type: "spring", stiffness: 180, damping: 26 }`, and `useReducedMotionSafe()` returning `{ reduce: boolean }` from `motion`'s `useReducedMotion`.

- [ ] **Step 1: Build components and a temporary `/design` route rendering each once.** Run `npm run build && npm start` (port 3000), screenshot `/design` at 1440px and 390px with the browser tool, critique it against frontend-design's calibration list (cream/terracotta, near-black/acid-green, identical rounded SaaS cards, eyebrow labels, middle dots), fix, and delete the `/design` route.
- [ ] **Step 2: `npx tsc --noEmit`; Step 3: Commit** (`feat: design tokens and base components`)

---

### Task 11: Playbook page and Start page

**Files:**
- Create: `app/playbook/page.tsx`, `src/components/playbook/PlaybookForm.tsx`, `src/components/playbook/RuleChips.tsx`, `app/page.tsx` (replace placeholder), `src/components/start/StartPrompt.tsx`, `src/components/start/MissionList.tsx`

**Playbook page behavior:**
- Three large writing surfaces (Bezel cards), labeled in plain language: "What you sell", "Who you sell to", "How you work". Helper text under each in one short sentence, with an example visible as placeholder text. Instrument Serif page heading: "Tell Loki how you sell."
- Debounced (800ms) `POST /api/profile/extract` as the playbook text changes; the returned chips settle in one at a time (stagger 70ms, spring, `layout`) under the playbook box. Each chip can be toggled; toggling updates local `rules`.
- "Save playbook" (`PUT /api/profile` with the edited `rules`) shows a quiet "Saved" confirmation in place of the button label for 1.5s. Disabled while any field is blank, with the reason in text next to it.
- Load from `GET /api/profile` on mount; skeleton for loading; error state explains what failed and offers retry.

**Start page behavior (`/`):**
- If the profile is empty, show a calm invitation to write the playbook first with a button to `/playbook` (no start prompt).
- Else: a large serif prompt "Who do you want to break into?" with a single input (autofocus), a one-line profile summary above it (first ~80 chars of "What you sell"), and a primary button "Start mission". Blank input: button disabled and a text hint. Submit → `POST /api/missions` then `router.push(/missions/[id])`. 409 → link to the playbook; other errors shown in plain words.
- Below: `MissionList` of earlier missions (company, status in words, when it started) linking to each room. Hidden when empty.

- [ ] **Step 1: Build both pages. Step 2: Verify with the browser tool** — empty-state start page, fill the playbook (use a realistic seller text about a developer productivity product), watch chips settle, save, return to start, check blank company refusal. Screenshot each state at 1440px and 390px and critique. **Step 3: Commit** (`feat: playbook and start pages`)

---

### Task 12: Mission room — chat, activity, plan strip, decision queue

**Files:**
- Create: `app/missions/[id]/page.tsx`, `src/components/room/MissionRoom.tsx`, `src/components/room/Chat.tsx`, `src/components/room/ActivityStream.tsx`, `src/components/room/PlanStrip.tsx`, `src/components/room/DecisionQueue.tsx`, `src/components/room/ApprovalCard.tsx`, `src/components/room/ScopeCard.tsx`, `src/components/room/HumanTaskCard.tsx`

**Behavior:**
- Layout from the spec: left column chat + activity stream; center constellation (Task 13) with the plan strip across its top; right column decision queue. Collapses to a single column below 768px in the order: plan strip, constellation, decision queue, activity.
- Mission header: company name in Instrument Serif, status in words ("Working", "Waiting for you", "Watching for signals", "Follow-up scheduled", "Milestone reached"), "Wake now" quiet button (calls `wake`).
- `ActivityStream`: one row per feed item, newest at the bottom, autoscroll that stops when the user scrolls up. Tool rows show the tool in plain words ("Searching the web", "Looking for people"), the `why` sentence, a status mark (running, done, failed, handed off, unavailable) without looping animation (running is a static ring; it resolves with a single quick transition). Source links for searches. DEMO items carry a visible DEMO badge. Memory rows read "Applying your preference: …". Rows enter with a short fade and 6px rise only for newly arrived events, never for the initial replay.
- `Chat`: input at the bottom of the left column; sending adds a seller row and calls `send`. While the agent runs, the input stays enabled (messages queue server-side because the lock rejects overlap: show "Loki is working. Your message will be read next" and disable send until `status !== "working"`).
- `PlanStrip`: serif headline plus steps as a horizontal list (wraps on mobile) with status marks; changes animate with `layout`.
- `DecisionQueue`: approval cards (to, subject, body shown, editable subject/body, buttons Approve and send to test inbox, Edit then approve, Reject, Decide later), scope cards ("Remember this for: This account only / Future similar accounts"), and open human tasks (what, why, link, suggested copy with a copy button, Done / Not now). Empty state invites: "Nothing needs you right now." Approving sends `resolve(interruptId, { decision, edits })`. Buttons show a pending state until the next event arrives.
- Failure states: SSE disconnected shows a small "Reconnecting…" line; run failure shows the message in plain words with "Try again" calling `wake`.

- [ ] **Step 1: Build components. Step 2: Verify in the browser** with a real mission against the live agent once the stack runs (needs Task 6 done): start a mission, watch the feed and plan fill, trigger an approval (first email with default rules), approve, confirm the DEMO transport message ("Email sent to your test inbox" if configured, otherwise a human task). Screenshot, critique, fix. **Step 3: Commit** (`feat: mission room panels`)

---

### Task 13: The constellation and the before/after panel

**Files:**
- Create: `src/components/room/Constellation.tsx`, `src/components/room/StakeholderNode.tsx`, `src/components/room/NodeDetail.tsx`, `src/components/room/ReplanPanel.tsx`

This is the one memorable thing. Read `design-motion-principles/references/motion-cookbook.md` (springs, FLIP) first.

**Constellation behavior:**
- SVG sized to its container via `ResizeObserver`. Center: the account name in Instrument Serif inside a soft disc. Faint concentric guide rings at priority radii (static, `white/5`), no labels except the account.
- Nodes from `layoutNodes`. Each node: a circle with initials; ring style by state: hypothesized = dashed periwinkle ring, hollow; confirmed advocate = solid mint filled; missing role = ghost dashed circle with the role name beneath ("Economic buyer, not found yet") at 55% opacity. The relationship stage fills a progress arc around the ring in five segments (identified 1/5 through advocate 5/5), animated with `pathLength` when it changes.
- Label under each node: name and title (small, sentence case). Overlap handling: if two labels collide, hide the lower-priority one's title until hover/focus.
- New node entry: `scale 0.85 → 1` and `opacity 0 → 1` with `SPRING_NODE`, and an evidence line draws from the center to the node over 450ms with `EASE` (`pathLength`). Only for nodes that arrive after first paint; the initial replay renders settled (no cascade).
- Evidence lines are thin periwinkle at 25% opacity; the line to a confirmed node is mint.
- Click or Enter on a node opens `NodeDetail` (Radix dialog or an anchored panel): role hypothesis in words, confidence, evidence list with source links, rationale, relationship stage with a "Mark meeting held" / "Mark advocate" control (calls `PATCH /api/stakeholders/[id]`, one step at a time, with the reason a step is unavailable shown in text), and the agent's note that this is a hypothesis.
- Keyboard: nodes are focusable buttons in priority order; arrow keys move focus; focus ring visible.

**Replan moment (the demo's centerpiece):**
- When the reducer sets `replan` (a `plan.updated` with a trigger), the affected node (the stakeholder named in the staged event, or the node whose priority changed) gets one amber ripple (a single expanding ring, `transform scale 1 → 2.4`, `opacity 0.6 → 0`, 900ms, once), then springs to its new radius. A ghost trail (dashed line plus a faint ghost node at `prevX/prevY`) marks where it was and fades after 6s.
- `ReplanPanel` slides in beside the constellation (`transform`/`opacity`, `EASE`, 450ms): two columns, "Before" (previous plan headline and the first two steps) and "After" (new headline, steps, and the `reason`), with the changed priority called out in words ("Priya moved from hold to approach first"). A DEMO badge appears when the trigger event was staged. Close button; reopenable from the plan strip while `plans.previous` exists.
- Reduced motion: no ripple, no spring travel; the node snaps to the new place and the panel appears without slide. The ghost trail remains (it is static information).

- [ ] **Step 1: Build. Step 2: Verify in the browser** with a real mission: nodes arrive one by one, a missing role renders as a ghost, trigger the staged signal from the demo drawer once Task 14 exists (until then, call `POST /api/demo/signal/[id]` with curl then `POST /api/missions/[id]/wake`), watch ripple, move, ghost trail and panel. Record a short screen capture or step through screenshots at 1440px and 390px. Critique against the motion skills' anti-checklist (no pulsing, no hover-scale everywhere, no stagger spam) and fix. **Step 3: Commit** (`feat: buying-group constellation and replan panel`)

---

### Task 14: Demo drawer and the memory flow

**Files:**
- Create: `src/components/room/DemoDrawer.tsx`

**Behavior:**
- Collapsed tab at the bottom-right labeled "Demo tools"; opens a small Bezel panel with a DEMO badge. Buttons: "Simulate signal" (`POST /api/demo/signal/[id]`, then `wake`), "Simulate reply" (`POST /api/demo/reply/[id]`, then `wake`; disabled with a reason in text if nobody has been contacted), "Wake now", "Reset demo" (confirm dialog; `POST /api/demo/reset`, then navigate to `/`). Each shows what it did in one plain line ("Inserted a staged signal about Priya. Marked DEMO.").
- Memory flow check: in a mission, type a correction in chat ("Don't approach executives yet, and remember that"). The agent calls `save_seller_preference`; a `ScopeCard` appears; choose "Future similar accounts". Start a second mission for another company and confirm the feed shows "Applying your preference: …" and the plan's first contact is not an executive. The prompt text in Task 4 already tells the agent to cite the preference in its `why`.

- [ ] **Step 1: Build. Step 2: Verify the full demo path in the browser** (see Task 15 rehearsal list). **Step 3: Commit** (`feat: demo drawer`)

---

### Task 15: Rehearsal, fallbacks, docs, full-suite run, final review

**Files:**
- Create: `README.md` (how to run, env, demo script, what is staged vs live, known limits), `docs/demo-script.md`
- Modify: whatever the rehearsal exposes

- [ ] **Step 1: Full verification once.** Run `npx tsc --noEmit && npm test && npm run build`. Expected: all green.
- [ ] **Step 2: Rehearse the whole demo on `next build && next start`** with a realistic playbook and a real target company, following spec section 2's ten criteria. Check each, and write down any miss.
  1. Playbook saved, mission started by a company name only.
  2. Real Crustdata and Exa calls with visible sources.
  3. Constellation shows hypotheses, a missing role, and a ghost node.
  4. First email asks for approval; approve; "Email sent to your test inbox" (if `NYLAS_GRANT_ID` and `LOKI_TEST_INBOX` are set) or a labeled handoff task.
  5. Reload the page: feed, nodes, plan, and pending cards all return.
  6. Simulate signal then wake: no model call happens on an idle wake (check the feed shows "Checked. Nothing new." and, via server logs, no Anthropic request).
  7. Replan panel shows a different plan from before.
  8. Chat correction → scope card → future → second mission applies it.
  9. Nothing says "sent" without a Nylas success.
  10. Restart the server mid-approval and resolve it afterwards.
- [ ] **Step 3: Fallbacks.** Add `data/cache/<company>.json` support in `find_people`/`web_search` only if live data proves thin for the chosen demo company: a cached result clearly labeled "Cached research" in the feed. Do not build it speculatively.
- [ ] **Step 4: Screenshot critique pass** on every screen at 1440px and 390px; remove one element per screen (frontend-design's final test); confirm reduced-motion behavior with the OS setting or emulation.
- [ ] **Step 5: One fresh reviewer on the whole branch** (most capable model, given the diff and the spec). Apply fixes in one batch, re-run the focused tests for touched modules, then one last `npm test`.
- [ ] **Step 6: Commit** (`docs: README, demo script; fixes from review`)

---

## Self-review (against the spec)

- Spec §2 criteria 1–10: covered by Tasks 5–8 (tools, policy, persistence), 7 (heartbeat, no-LLM idle path), 12–14 (UI), 15 (rehearsal).
- §4 stack: Task 0. §5 keys: Task 0 (`.env`), Task 3 (providers). §6 data model: Task 2. §7 playbook and rules: Tasks 4, 8, 11. §8 tools and policy gate: Tasks 5, 6. §9 heartbeat, staged events, memory: Tasks 7, 8, 14. §10 API: Task 8. §11 UI: Tasks 10–14. §13 risks: spike in Task 1, `next start` in Global Constraints, cached fallback in Task 15.
- Deviations are listed at the top and Task 0 writes them into the spec.
- Type names used across tasks (`RunInput`, `ToolContext`, `Providers`, `MissionView`, `FeedItem`, interrupt payload shapes) are defined where first produced and reused unchanged.
- No placeholders remain except UI components, which carry behavior specs and verification steps rather than full JSX by design; their logic modules (reducer, layout) have full interfaces and tests.
