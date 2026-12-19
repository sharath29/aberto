# Loki: Account Relationship Agent — Design

Date: 2026-10-18
Status: Draft for review
Audience: anyone building Loki. No prior context needed.

## 1. What Loki is

Loki is a hackathon demo of an agent that owns an account-level relationship goal for a seller.

The seller writes down what they sell, who they sell to, and how they like to work. Then they name one target company ("Break into Acme"). Loki researches the company, forms hypotheses about who plays which buying role, picks a next move, and either acts or asks the seller. It keeps working after the chat closes: a heartbeat wakes it when something changes, and it re-plans.

This is a demo, not a product. It is built for fast iteration and for a stage. It will not be deployed to production, has no authentication, and has one hard-coded seller.

### The problem it addresses

Sellers cannot sustain the effort needed to find and build relationships with the right buying stakeholders across all their accounts. Titles and org charts show who works somewhere, not who matters for a particular purchase. Sellers widen their contacts too late, usually after a champion goes silent or leaves.

Evidence boundary: one seller interview supports the mechanism. It does not prove prevalence, lost revenue, or that more outreach would have closed deals. The UI and copy must not claim otherwise.

### Honesty rules (apply everywhere in code and UI)

- Contacted is not replied, replied is not engaged, engaged is not a trusted advocate. Relationship status moves one step at a time, and only on a real event.
- A "potential champion" is a hypothesis. Inferred pain is never presented as fact.
- Nothing is labeled "sent" unless the transport returned success. A tool listed as unavailable is never described as used.
- Staged data is always labeled DEMO, in the UI and in the agent's prompt.

## 2. Demo success criteria

The demo is done when all of these work:

1. The seller fills in the Playbook page, types a company, and a mission starts.
2. At least one real (non-mocked) research call runs, and its sources are visible.
3. The constellation shows hypotheses, known facts, and missing roles separately.
4. A safe action executes (a test email), or a human task is created where execution is not supported.
5. The approval rules from the playbook are enforced in code before any send.
6. Mission state and event history survive a page reload.
7. The heartbeat wakes the mission and reacts to a new event, not a repeated prompt.
8. The agent's response to the staged signal is visibly different from its first plan (before and after panel).
9. A seller correction is saved and reused in a second mission.
10. A mission with no changes costs no model call.

## 3. Scope

In scope: the seller Playbook page, mission start, the mission room (chat, constellation, decision queue, activity stream, plan strip), the heartbeat, a demo drawer, seller memory.

Out of scope: authentication, multi-seller support, production hosting, LinkedIn automation, CRM sync, a vector database, sub-agents, advanced observability, a general policy compiler.

## 4. Stack

One Next.js app (App Router, TypeScript) is the frontend and the backend.

| Layer | Choice |
|---|---|
| Framework | Next.js, built and run with `next build && next start` for the demo |
| Agent | `deepagents` (JS, from langchain-ai/deepagentsjs) on LangGraph |
| Model | Claude through `@langchain/anthropic` |
| Persistence | SQLite via `better-sqlite3` for app data, plus a LangGraph SQLite checkpointer for agent threads |
| Schemas | Zod |
| Streaming | Server-Sent Events from a route handler |
| Heartbeat | `node-cron`, started once from `instrumentation.ts` behind a global singleton guard |
| UI | Tailwind v4, `motion`, Radix primitives, Phosphor Light icons, Instrument Serif and Geist fonts |

Why `next start`: in dev mode, hot reload can start the heartbeat twice or kill it. The tick logic also sits behind `POST /api/heartbeat/tick`, so the UI can trigger it.

Why deepagents: the hand-written alternative would need saved-state resume, pause-for-approval, and streaming. LangGraph under deepagents provides all three. We turn off sub-agents and the virtual filesystem and keep the planning tool.

## 5. Keys and data providers

Keys live in Loki's gitignored `.env`. Never print or commit them. These calls spend real credits, so keep call volume low and cache results.

| Key | Used for | State |
|---|---|---|
| `EXA_API_KEY` | web and news search, people search fallback | set |
| `CRUSTDATA_API_KEY` | people search and enrichment | set |
| `FULLENRICH_API_KEY` | work emails, approved contacts only | set |
| `NYLAS_API_KEY` | sending test email | set |
| `ANTHROPIC_API_KEY` | the agent model | set |

Not needed and not set: Apollo, RocketReach, Resend, Instantly, HeyReach. Autobound is not used.

Open items to confirm before the matching task starts:
- A Nylas grant id for a test mailbox. Without it, `send_message` falls back to a human task.
- Whether the keys point at prod or dev. Not checked.
- Crustdata people-search filters for role and seniority. Not yet verified.

## 6. Data model

One seller, `seller_id = "demo"`. All records are SQLite rows with JSON columns where structure is loose.

| Table | Fields that matter |
|---|---|
| `seller_profile` | `products_text`, `icp_text`, `playbook_text`, `compiled_rules` (JSON), `updated_at` |
| `mission` | `id`, `company`, `domain`, `goal`, `status`, `thread_id`, `last_checked_at`, `next_check_at` |
| `stakeholder` | `mission_id`, `name`, `title`, `role_hypothesis`, `evidence` (JSON, with source URLs), `confidence`, `relationship_status`, `is_missing_role` |
| `event` | `mission_id`, `type`, `payload`, `is_demo`, `processed_at`, `created_at` |
| `action` | `mission_id`, `tool`, `arguments`, `why`, `status`, `approval_status`, `result`, `created_at` |
| `human_task` | `mission_id`, `person`, `action`, `why`, `url`, `suggested_copy`, `status` |
| `seller_memory` | `scope` (this account or future accounts), `kind`, `text`, `source_mission_id` |
| `plan_snapshot` | `mission_id`, `taken_at`, `trigger_event_id`, `plan` (JSON) |

Relationship status values, in order: identified, contacted, replied, meeting held, confirmed advocate. Action status values: planned, drafted, awaiting approval, approved, executed, failed.

## 7. Seller Playbook

Three plain-text fields: products and solutions, ICP, playbook. Stored exactly as typed.

On save, one short Claude call extracts approval rules from the playbook text into JSON, for example:

```json
{
  "approve_first_email": true,
  "approve_executives": true,
  "draft_inbound_replies": true,
  "linkedin_actions": "human_task_only"
}
```

The rules appear as chips under the playbook box. The seller can edit or remove a chip. The edited chips, not the text, are what code enforces. The extraction never replaces the typed text.

The agent reads all three fields, the rules, and the seller memories at the start of every run, including heartbeat runs. There is no retrieval step. Edits take effect at the next run. Starting a mission with an empty profile sends the seller to the Playbook page first.

## 8. Agent and tools

A mission is one deepagents agent and one LangGraph thread (`thread_id = mission id`). Heartbeat wake-ups resume the same thread.

Tools, as LangChain tools with Zod schemas. Every tool call must include a short `why` and evidence references. Those are the only reasoning stored.

| Tool | Backed by | Notes |
|---|---|---|
| `web_search` | Exa | Real. Sources shown in the UI. |
| `find_people` | Crustdata, Exa people search as fallback | Real. Names and titles only. |
| `check_account_signals` | Exa recent news, plus staged events | Staged events carry `is_demo` and a DEMO badge. |
| `send_message` | Nylas, test inbox | Falls back to a human task if no grant. |
| `create_human_task` | local | LinkedIn comments, intro requests, event attendance. |
| `save_account_finding` | local | Writes stakeholders, evidence, role updates. |
| `save_seller_preference` | local | Writes seller memory. |
| `get_account_context`, `create_outreach` | none | Registered as unavailable so the agent cannot claim to use them. |

FullEnrich runs only for a contact the seller has approved.

### Policy gate

Each side-effecting tool checks the compiled rules itself. If approval is needed, it calls LangGraph `interrupt()`. The run pauses, the UI shows an approval card (approve, edit, reject, defer), and approving resumes the run. The model cannot skip this, because the check is in the tool code.

### Run bounds

A recursion limit of about 6 tool steps per wake-up. A run ends in one clear state: awaiting seller, awaiting signal, follow-up scheduled, or milestone reached. The built-in planning tool feeds the plan strip in the UI.

### Spike first

The first task in the implementation plan is a spike of about one hour. It must prove, end to end: a deepagents agent with a SQLite checkpointer, a tool that calls `interrupt()`, a resume after approval, and a stream of events. If the spike fails, stop and decide the fallback with the user before building anything else.

## 9. Heartbeat, staged events, and memory

### Heartbeat

Every minute during the demo (longer otherwise), find active missions whose `next_check_at` is due. For each, check new signals, new reply events, and due follow-ups.

- Nothing changed: save `last_checked_at`, write a visible "checked, nothing new" line, sleep. No model call.
- Something changed: save the new events, take a `plan_snapshot`, resume the mission thread.

`POST /api/heartbeat/tick` runs the same logic on demand. The "Wake now" button calls it.

### Staged signal and staged reply

The demo drawer has "Simulate signal" and "Simulate reply". Each inserts one event with `is_demo = true`, a source and a date. The agent's prompt states that the event is staged and must never be described as live news. The agent's response is real.

When a reply event arrives, code pauses pending touches for that mission first, then the agent re-plans.

After the re-plan, the UI shows a before and after panel built from the two plan snapshots: the changed priority, the reason, and the new action.

### Seller memory

After a strategy correction, the agent asks one thing: apply to this account only, or to future similar accounts? "Future" saves a `seller_memory` row. Every later mission loads these next to the profile. When one is applied, the activity stream says "Applying your preference: …". Wording in the UI: a stored correction shows what the seller prefers, not that the strategy performs better.

## 10. API

| Route | Purpose |
|---|---|
| `GET`, `PUT /api/profile` | Read and save the Playbook; save triggers rule extraction |
| `POST /api/missions` | Create a mission from a company name |
| `GET /api/missions`, `GET /api/missions/[id]` | List missions; mission state, stakeholders, tasks |
| `POST /api/missions/[id]/messages` | Seller chat, corrections, approvals |
| `GET /api/missions/[id]/events` | SSE stream; replays saved events on connect |
| `POST /api/missions/[id]/wake` | Wake one mission now |
| `POST /api/tasks/[id]/resolve` | Approve, reject, complete, or defer a task |
| `POST /api/heartbeat/tick` | Run the heartbeat once |
| `POST /api/demo/signal/[missionId]`, `POST /api/demo/reply/[missionId]`, `POST /api/demo/reset` | Demo drawer actions |

## 11. UI

Direction: a map of people around a company. Dark deep-indigo, nested double-bezel cards, one memorable element.

Rulings across the three design skills used (anthropics frontend-design, taste-skill soft-skill, design-motion-principles):

- Spend boldness in one place: the constellation.
- Use soft-skill for material finish: nested cards, spring easing, only transform and opacity animated.
- No looping or pulsing decoration. Every motion is tied to a real agent event.
- No fade-up on every section, no all-caps eyebrows, no gradient-wash cards.
- Reduced motion is handled in the same code as each animation.

Palette: ink `#0E1226`, dusk `#1A2040`, hypothesis periwinkle `#8EA2FF`, confirmed mint `#5BE3B0`, signal amber `#FFB347`, blocker coral `#FF7A7A`. Fonts: Instrument Serif for a few large human moments, Geist for the interface. Icons: Phosphor Light. Copy is plain and active.

### The constellation

The account sits in the center. Stakeholders are nodes on a deterministic role-based layout in hand-built SVG.

- A node springs in when the agent finds the person, and an evidence line draws out to it.
- A hypothesized role is a dashed hollow ring. A confirmed one is filled.
- A missing role is a ghost node, labeled "Economic buyer, not found yet".
- The relationship stage fills the ring in five steps.
- When the staged signal arrives, an amber ripple travels out from that person's node. The node moves toward the center, a ghost trail marks where it was, and the before and after panel opens.

### Screens

1. Playbook: three writing surfaces; rule chips settle in one at a time after save.
2. Start: one large prompt, "Who do you want to break into?", with a profile summary above.
3. Mission room: chat and activity stream on the left, constellation and plan strip in the center, approval cards and human tasks on the right.
4. Demo drawer: collapsed, labeled DEMO. Holds Simulate signal, Simulate reply, Wake now, Reset.

Quality floor: visible focus, reduced motion, works at phone width. After each screen, take a screenshot and critique it before moving on.

## 12. Project layout

```
loki/
  app/                    pages and route handlers
  src/agent/              agent factory, prompt, policy gate, rule extraction
  src/tools/              one file per tool
  src/store/              SQLite access
  src/heartbeat/          tick logic, cron start
  src/demo/               staged event fixtures
  src/components/         constellation, activity stream, cards
  docs/superpowers/       specs and plans
  .claude/skills/         the three design skills
```

## 13. Risks

| Risk | Plan |
|---|---|
| deepagents JS `interrupt` and resume may not behave as expected | Spike first (section 8) |
| Heartbeat unstable under dev hot reload | `next start` plus singleton guard plus manual tick |
| Spending credits on every rehearsal | Cache one company's research; cap call volume |
| Live provider returns thin data for a target | Cached fallback result for one rehearsed company, clearly labeled |
| Demo failure on stage | Reset path and a recorded backup run |

## 14. Changes found while planning (these override earlier sections)

| Earlier text | Now |
|---|---|
| The built-in planning tool feeds the plan strip | Loki's own `set_plan` tool writes a plan row. In deepagents 1.15.1 the todo middleware is opt-in, and our own tool gives exact before and after snapshots. |
| `node-cron` runs the heartbeat | A `setInterval` started from `instrumentation.ts` (guarded so it starts once). Simpler, and seconds-level intervals suit the demo. |
| FullEnrich supplies work emails | Dropped. No real prospect is ever emailed. |
| `send_message` emails the prospect | The email transport always sends to `LOKI_TEST_INBOX` and tags the subject `[Loki test → Name]`. Without a Nylas grant and test inbox it becomes a human task. |
| `POST /api/tasks/[id]/resolve` covers approvals | Approvals and scope questions go through `POST /api/missions/[id]/resolve` (they are LangGraph interrupts). Human tasks keep `/api/tasks/[id]/resolve`. |
| The agent updates relationship status | The agent can only record `identified`. Code sets `contacted` when a send succeeds and `replied` on a reply event. The seller sets `meeting_held` and `confirmed_advocate` in the UI. |
