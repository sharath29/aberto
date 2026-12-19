# Pitfalls found while building Loki

- deepagents 1.15.1: the todo middleware is opt-in and the filesystem tools cannot be removed. Loki uses its own `set_plan` tool and tells the agent not to use file or task tools.
- `@langchain/langgraph-checkpoint-sqlite` depends on `better-sqlite3` ^12.10. The app pins the same major so one copy is installed.
- Shell tool calls in this environment reset the working directory between calls. Use absolute paths when sourcing `.env`.
- Next 16 route handlers receive `params` as a Promise.
- Crustdata `/person/search` works with `company_website_domain` (in), `seniority_level` (in) and `title` ((.)) on `experience.employment_details.current.*`. Header `x-api-version: 2025-11-01`.

## Spike results (Task 1, verified)
- `interrupt()` pauses the run. The last `values` chunk contains only `__interrupt__`, so track messages from earlier chunks. Pending interrupts come from `agent.getState(config).tasks[].interrupts`, each `{ id, value }`.
- A brand-new `createDeepAgent` plus a new `SqliteSaver` on the same file still sees the pending interrupt (restart-safe).
- Resume with `new Command({ resume: { [interruptId]: value } })` works. A tool body runs again from the top on resume, so everything before `interrupt()` must be idempotent.
- The tool call id is available as `config.toolCall.id` inside a tool.
- A fresh `ScriptedModel` restarts its script; tests that simulate a restart must skip already-consumed messages.
- Live: `claude-sonnet-5-5` through `@langchain/anthropic` calls tools and finishes correctly via deepagents.
- `claude-sonnet-5-5` and `claude-haiku-5-5` reject `temperature`. Never pass it to ChatAnthropic; the error is swallowed by any try/catch fallback, so test model calls live.
- A handed-off action must never be stored as `executed` (it would count as a real send). It has its own `handed_off` status.

## Seeing the room without touching real data
- `.env` may set `LOKI_TURSO_URL`. Next loads it for `next start`, so a throwaway database opened by the server becomes a replica of the hosted one. Start the server with `LOKI_TURSO_URL= LOKI_TURSO_TOKEN=` (empty, not unset) so it stays local. `scripts/serve-smoke.sh` does this now. `tsx` scripts do not read `.env`, so seeding is always local.
- A `next dev` server may already be running on :3001 against `data/loki.db`. Do not seed into that database. Use `next build` and `next start -p 3100` on `data/smoke.db`; Next 16 keeps dev output in `.next/dev`, so the two do not clash.
- `scripts/seed-demo.ts path` seeds a mission with a brief, a setback, scheduled steps, a proposal from Aberto and a pending approval.
