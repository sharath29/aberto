# Tasks and cadences in Aberto

The behaviour comes first (`docs/how-a-sales-agent-works.md`, `src/agent/sales-strategy.ts`). This is how the product carries it. Nothing here is meant to decide what a good salesperson does.

## The model

One table, `path_step`, holds the plan. A row is one of:

- a **task**: an outcome with an `owner` (`agent` or `seller`), a `done_when`, and either a date (`at`) or a `condition` it waits for. A task for the seller carries its preparation in `detail`.
- an **outreach task**, a cadence: one row for the person, with one child row per **touch** (`parent_id`, `touch_no`, `kind` email or linkedin, `message` the full text (subject, body, follow-up), `draft` its first words for the timeline, `detail` the ask, `approval` `needs_approval` or `approved` (the seller read exactly these words). Every message starts as `needs_approval`; approving the play approves them all, and a message added later asks on its own. A LinkedIn touch is a connection request: an empty `message.body` means no note). The cadence row's `at` is the day Aberto comes back to decide what silence means.
- the **close**: one row per mission, where the deal ends, won or lost.

The past is not a row. It is the event log, which only grows.

## Where each behaviour is enforced

| Behaviour | Where |
|---|---|
| The whole plan exists before anything is sent, handed off or finished | `planMissing` in `path.ts`, checked in `send_message`, `create_human_task` and `finish_run` (`tools.ts`), then backed up by `ensureSequence` in `runner.ts` and Wake now in `tick.ts` |
| A reply ends a person's cadence | `stopCadencesForReply`, called by the heartbeat before the agent runs |
| A touch that went out is done; a rejected one is skipped | `markTouchDone` and `skipTouch`, called from `runTool` |
| A cadence's touches are due on their days | `listDueSteps` and `describeDue`; each wakes the agent once |
| Silence at the end of a cadence is a decision | the cadence row is due after its last touch, plus three business days |
| A pause ends | the paused cadence row is due on the `until` date |
| Never two people on one day | `sameDayClash` at planning, `assertNoSameDaySend` at sending |
| The seller's edits stand | `edited_by` on every row; the agent's changes to what the seller shaped become proposals |
| The play's one approval | `mission.play_approved_at`, set by `approvePlay` in `path.ts`; nothing is sent or comes due before it |
| The seller's approval rules | `evaluateSend` in `policy.ts` for anything sent without a prior approval, and a message added after the play was approved |

## What this does not do yet

- The agent cannot see meetings. After one passes it must ask the seller what happened.
- A LinkedIn connection being accepted does not wake the agent.
- There is no do-not-contact list that lasts across missions, and no place yet to record the seller's warm paths and history with an account; Aberto asks for them as a task.
- A shared day the seller accepted (Aberto proposed two people on one day and the seller said yes) is still refused at the moment of an automatic send. Aberto is told to move the touch or ask. It costs a refused message, not an unsafe one; honouring it needs a flag on the touch.
- A touch Aberto was woken for during a model outage is offered again only when the seller presses Wake now, so an outage cannot make Aberto retry and spend calls on every heartbeat.
- Out-of-office, bounces and requests to stop are read by the agent from a reply and then applied with stop or pause. Only a reply from a person is turned into an exit by code.
