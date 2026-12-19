# Loki

An agent that owns an account-level relationship goal for a seller. You tell Loki how you sell, name a company, and it researches the buying group, forms role hypotheses with evidence, acts or hands off under your approval rules, and keeps working through a heartbeat that wakes it when something changes.

This is a hackathon demo. It has one hard-coded seller, no authentication, and is not meant for production.

## Run it

```bash
npm install
cp .env.example .env     # then fill in the keys below
npm run build && npm start   # http://localhost:3000
```

Use `next build` and `next start`, not `next dev`. The heartbeat starts once from `instrumentation.ts`, and dev-mode hot reload can start it twice or kill it.

### Environment

| Variable | Needed for |
|---|---|
| `ANTHROPIC_API_KEY` | The agent (Claude) and playbook rule extraction |
| `EXA_API_KEY` | Web and news search, people search fallback |
| `CRUSTDATA_API_KEY`, `CRUSTDATA_BASE_URL` | People search by company, seniority and title |
| `FULLENRICH_API_KEY`, `FULLENRICH_BASE_URL` | Real work-email lookup (about 30 seconds and one credit per person) |
| `HEYREACH_API_KEY` | LinkedIn touches (see below) |
| `LOKI_LINKEDIN_TEST_PROFILE` | The only LinkedIn profile Loki ever contacts: your own test profile |
| `HEYREACH_WEBHOOK_SECRET`, `LOKI_PUBLIC_URL` | Optional. Let HeyReach report back (connection sent, accepted, reply). Needs a public address, such as a tunnel |
| `NYLAS_API_KEY`, `NYLAS_GRANT_ID` | Sending the test email |
| `LOKI_TEST_INBOX` | The only address Loki ever emails (your own) |
| `LOKI_HEARTBEAT_SECONDS` | Heartbeat interval, default 20 |
| `LOKI_MODEL` | Agent model, default `claude-sonnet-5-5` |

Without `NYLAS_GRANT_ID` and `LOKI_TEST_INBOX`, an approved email becomes a human task instead of being sent. Loki says so; it never claims a send that did not happen.

## LinkedIn

Loki can run LinkedIn touches through HeyReach, and the seller never sees any HeyReach concepts. There are no campaigns, lists or sequences in the UI: only people, touches and plain status words (Queued, Connection request sent, Connected, Follow-up sent, Replied).

How it works underneath:
- On the first touch of each type Loki creates a small hidden list and campaign in HeyReach (view profile, like a recent post, connection request with or without a note, optional follow-up once they accept) and remembers them. The steps are fixed placeholders. The actual note and follow-up are written per person, approved by the seller, and stored on the lead.
- Aberto does LinkedIn work itself, whatever the playbook says about who does it: a connection request (with a note, or with no note at all, which goes as a plain request), after liking a recent post, and a message once connected. The planned LinkedIn steps are part of the play, covered by its one approval. There is no "LinkedIn stays with you" rule any more. The tool tells Aberto plainly what will happen ("a recent post will be liked, then the connection request will be sent"), and where HeyReach is not set up the step is still recorded and acknowledged the same way.
- A touch is only ever "queued" until HeyReach reports it happened. The person's relationship stage moves on those reports, never on the click.
- Like email, touches go to your own test profile (`LOKI_LINKEDIN_TEST_PROFILE`), never to the prospect.

To set it up: add `HEYREACH_API_KEY`, connect a LinkedIn account in HeyReach, set `LOKI_LINKEDIN_TEST_PROFILE`, then run `npx tsx scripts/heyreach-spike.ts` once. It checks every HeyReach call against the real API and prints the few things the code guesses at (which branch means "accepted", which call starts a campaign, whether per-person text fills the placeholders). With `--send` it also queues one real test touch.

For live status updates, expose the app (for example with a tunnel), set `LOKI_PUBLIC_URL` and `HEYREACH_WEBHOOK_SECRET`, and Loki registers its webhooks on the first touch. Without them the touch is sent but its status stays "Queued".

## How Loki thinks

Loki is written to act like a sharp chief of staff, not an executor. After its first research it gives a verdict on whether the account fits your ICP (strong, partial, weak or unclear) with the facts that decided it. A weak fit holds outreach and email lookups in code until you press "Pursue anyway", and Loki says what it would pursue instead. Every draft needs one real, sourced reason to contact that person now, or Loki says it has none and proposes a lighter first step. One mission is one account: if you name another company in the chat, Loki does not research it there and instead offers a "Start mission" button. You read one short message per run (at most about 100 words, plain text, the answer first), and when a weak fit puts outreach on hold, Loki closes the tasks that contradict it. Names masked to an initial are treated as unverified. It labels what it knows versus infers, keeps its plan honest (it cannot finish a run with a plan that predates what just happened), and keeps its mid-run narration out of your chat.

## The mission room

One header, one segmented control. On the start screens it switches Start and Playbook. Inside a mission it flips: a back button and the account on the left, **Brief**, **Orbit** and **Play** in the middle, demo tools and Wake now on the right. The room is as tall as the screen and the page never scrolls; each column scrolls on its own. On a desktop Aberto's chat is pinned to a left sidebar on every view: the whole conversation with what Aberto is doing as it works (the Activity toggle hides the work and leaves the talk), and the input at the bottom. Brief and Orbit are each two columns, the chat and the page. Play is three: the chat, the timeline and the selected task. On a narrower screen the chat is a bar at the bottom and the selected task opens under its row.

- **Brief.** Aberto's account brief: one page that scrolls. It starts as a general brief about the company, written before Aberto looks for people (the tools refuse `find_people` until it exists): what they do and what a rep cares about, from Crustdata company data (`enrich_company`: size and growth, headquarters, funding, revenue estimate, biggest teams) and a web search. It then evolves as the people, the fit and the signals teach Aberto more. Crustdata's company logo, when it has one, is stored on the mission and shows in the header and the mission list, with the company's first letter as the fallback.
- **Orbit.** The buying group, which stays put. The company's logo, when Crustdata has one, sits in the middle with the name below it; without one the name is in the middle. Each brief statement says whether it is known (sourced), inferred or unknown. Clicking a person opens why they matter. People show their Crustdata profile photo (kept as `photo_url`, never shown to the model); initials stand in while it loads or if it fails, and people researched before photos existed get theirs the next time they are researched. While Aberto works, both panes show a loader that names the step Aberto is on.
- **Home and Needs you.** Home is the box that starts a mission, with a paperclip that attaches a CSV of accounts: one account per row, with a company name, domain, website or company LinkedIn page (a header row such as `company,website,linkedin` is used if present; without one each cell is recognised by what it looks like). Aberto starts a mission for each, a few at a time. Only the first ten accounts in a file are started, and the app does not say so. **Needs you** is a tab beside Start and Playbook with a count: everything waiting on you across every account (approvals, tasks, questions, written messages to approve, proposed plan changes), grouped by account, in a centred column like Start and Playbook. It works as an accordion: picking an item opens its card right under it (picking it again closes it), with the same actions as in the mission: approve, reject, edit, mark done. A link opens the mission itself. Anything that talks to Aberto (a message, an answer, "ask why") is sent and then takes you to the mission, where Aberto is working.
- **Play.** Aberto's plan for an account, from first research to the close, shown as a **timeline** (vertical) or a **calendar** (month grid; a sequence appears as its touches, what waits on you sits on today, and rows with no day yet are listed under the month) with a switch above it. Either way the selected task is in a card to the right. Aberto does the research, finds the people and lays out the whole play in one run: a sequence for each person, every message written in full, the LinkedIn steps Aberto does itself (like a recent post, then send a connection request with or without a note), and a task for you only where no tool of Aberto's can do the work. You review all of it once and press **Approve the play**: one approval for the account, shown at the top of the Play tab and as the first item in **Needs you**. Nothing goes out before that, and what is due is held until you approve; a sequence whose days passed while it waited starts afresh. After approval the play runs on its own, and only what Aberto adds later asks again: a new task is proposed to you, and a new message waits for its own approval. Every sequence opens with its **angle**: two or three plain sentences (at most 60 words) saying who the person is to the deal, what Aberto leads with and why it should land, shown on the sequence and listed per person on the approval card so you can approve the play at a glance. At the bottom of whatever you have open (the brief, the orbit, a task or a message on the play) there is always a **Tell Aberto to do something else** box: what you write lands in the chat on the left as your own message, tagged with what you were looking at, and Aberto reads it knowing what "this" means. Aberto never schedules research for later; it does it now. Rows about email carry the Gmail logo and rows about LinkedIn the LinkedIn logo: touches, a sequence on one channel, and tasks or approvals that name the channel.
  - Every task has a short title and a one-sentence description the seller can read at a glance; everything else sits under "Details". Aberto writes that sentence, and the plan refuses a task without one (title at most 8 words, summary at most 25).
  - On the first run Aberto lays out the whole plan so the seller reviews it once and lets it run; the approval rules still apply when each step comes due. Research is one moment on the path ("Researched Acme: 5 people found, strong fit"), not four.

The primary action is green throughout; red is kept for setbacks and removals.

## How Aberto plans: tasks and cadences

The Playbook page has two controls, shown as chips you can tap, and they are the only approval rules: **You approve the play** (on by default: a play waits for your one approval before anything in it runs; off, a play starts the moment Aberto lays it out, and any play that was waiting starts too) and **You approve replies** (on by default: a reply to someone who wrote in is drafted for you, not sent). They start on, are read from your playbook text when it says so, and can always be changed by hand. There are no per-message rules: the old "approve first emails" and "approve executive outreach" rules and the LinkedIn rule are gone, because the play's approval covers those messages.

Aberto works toward the close by creating **tasks**. A task is an outcome with an owner, a done-when and a by-when, or what it waits for ("Get a first conversation with Priya", never "send an email"). Aberto owns a task when it can do it, with or without the seller's approval depending on the playbook. The seller owns it when it needs a human or a capability Aberto lacks (a call, a warm introduction, a comment on a post), and Aberto prepares it for them.

Reaching a person is never one email. It is a **cadence**: a designed sequence of touches (day, channel, one ask) that handles silence, with **every message written in full** when the cadence is planned: an email has a subject and a body, a LinkedIn touch a connection note and an optional follow-up, and none has a placeholder. The whole plan is laid out on the first run so the seller reviews it once. The timeline shows each person's cadence as one step; expanding it lists the touches, and every message can be read in place. The seller approves the **whole play once**, not message by message or sequence by sequence. A message added after that is new, so its sequence shows **Approve the sequence** (one button for everything new in it), and a single message can still be opened to edit, skip or approve on its own. At send time an approved message goes out as is, with no second prompt, but only if the words are unchanged: if Aberto rewrites it because the facts changed, or the send differs by a word, the approval is asked for again. A touch planned before this existed has no written message; Aberto writes it on its day and the usual approval card appears.

The prompt is split in two on purpose. **`src/agent/sales-strategy.ts` is how Aberto sells**: the seller's own words from the Playbook page (what they sell, who they sell to, and optional preferences for how they work) and the corrections they have made, followed by how a good salesperson works an account. The strong defaults live there, so a rep with no playbook still sells well: who to reach and in what order (the people closest to the pain first, the most senior last, never two people on one day), LinkedIn warm-up before any email (liked posts, a request with no note, no pitch, executives only after two colleagues accept), how big the first play is (the map holds as many people as the account has across its teams, but the first play is at most three people from at least two teams, four touches each by default, one task that waits for the next wave, planned one person at a time, with one brief, so it is ready fast), how a message reads (casual, lowercase short subjects, 40 to 70 words, one honest reason, who the seller is in one clause, one yes-or-no question; when a person has no signal of their own the reason is role-level, never invented, and Aberto only says what its sources say), follow-ups, and what to do with each kind of reply. The playbook's "How you like to work" box is optional and holds preferences only; where it differs from the defaults, it wins. It names no tools and no product mechanics, so it reads as a description of selling and is the file to change when the strategy should change. The general approach in it was written from first principles by a fresh agent (see `docs/how-a-sales-agent-works.md`). **`src/agent/operating-rules.ts` is everything else**: who Aberto is, who has authority, what it must never claim, how it speaks to the seller, the approval rules, and the mechanics that map its work onto the tools. `src/agent/prompt.ts` only puts them together. The order is: who Aberto is; who the seller is (the name, company and one-line introduction on the Playbook page, all optional; Aberto never invents what is blank); the seller's own words, framed so that "I" means the seller; how to work an account; the general rules, in the order of work (research, brief, people, fit, play, finish); the approval rules; the mechanics, with one worked example of an angle, an email and a question; then the state of the mission, and last a short "before you finish" checklist. The state holds what a rewrite or re-plan starts from: the brief as last written, the people with their relationship and evidence, the last things that happened (demo labels removed), and the plan with the start of each written message. The seller's playbook is also where "who is writing" lives: three optional boxes above the text fields.

The model is shown only Aberto's own tools. The framework's file and sub-agent tools are removed (`src/agent/agent.ts`), the two placeholder tools for a CRM and an outside sequencer are gone, and there is no separate strategy tool: the plan is the play, laid out and changed with `plan_work`. (Plans written by the old strategy tool still replay in old missions.)

The rules below are enforced in code (`src/agent/path.ts`, `src/agent/tools.ts`), not in the prompt:
- **No plan, no action.** Aberto cannot send a message, hand a task to the seller or finish a run until a plan exists. If a run ends any other way (a pause, a failure, running out of steps) with people found and no plan, another run is started whose only job is the plan. Wake now does the same for a mission stuck that way.
- **Exit rules run in code.** A reply from a person ends their cadence at once, before the agent reads it, whatever state it was in. A touch that goes out is marked done by the system. Finishing a task ends its cadence. A rejected message skips its touch. Aberto handles the rest with stop, pause (with an end date, and it is woken when the pause ends) and resume.
- **Never two people on one day.** Two people at the company are never contacted on the same day without the seller's say, at planning time and again at the moment of an automatic send. LinkedIn touches are refused when the playbook keeps LinkedIn with the seller.
- **The seller's edits stand.** Anything the seller moved, reworded, added or removed is theirs. If Aberto wants to change it or bring it back, the change becomes a proposal, and nothing applies until the seller accepts. Aberto can also set `ask_seller` on anything it is unsure about.
- **The past is the event log.** Nothing on the road behind you is an editable row, so neither Aberto nor the seller can change it. Aberto can add a line to it with `record_outcome` (a setback, a win) and nothing else.
- **Things come due once.** A touch or task that comes due wakes the agent once. A pending decision is never set aside for it. Wake now offers again what Aberto was woken for and did not handle.
- **Aberto proposes the close, the seller confirms it.** A closed deal stops waking, stops everything still scheduled, accepts no messages, and stays closed even if the seller keeps talking to Aberto.

## What is live and what is staged

Live: Crustdata people search, FullEnrich work emails, Exa web search, the Claude agent, approvals, the heartbeat, the Nylas test email.

Staged, always labeled DEMO: in the Demo tools panel, a box to type any signal yourself ("We met Xavier on Tuesday, he wants security to review it") plus the "Simulate signal" and "Simulate reply" buttons. A typed signal reaches Aberto as news the seller reported; Aberto wakes, records what happened, and checks that every task and sequence on the path still holds. The agent's reaction to them is real. The label is for the seller's screen only: the agent is not told an input is staged, so it reads a simulated signal or reply as real and acts on it (`eventForAgent` in `src/agent/prompt.ts` strips the label before the agent sees it).

Work emails are real: Loki looks them up with FullEnrich from the person's LinkedIn profile only (a name and company alone often match the wrong person, so without a profile there is no lookup), once per person, at most three per run, and shows them on the person, on the approval card and as an "@" on the map. A lookup that finds nothing is remembered so it is not paid for twice. If FullEnrich's own profile says the person now works somewhere else, the address is kept but flagged as possibly out of date. A rate-limited lookup waits and retries once.

Safety: `send_message` never emails a prospect, even when their real address is known. The transport always sends to `LOKI_TEST_INBOX` and tags the subject `[Aberto test → Name]`.

## How it fits together

- One Next.js app (App Router). Route handlers are the API. `GET /api/missions/[id]/events` is a Server-Sent Events stream that replays saved events first.
- The agent is a `deepagents` agent on LangGraph, one thread per mission, checkpointed in SQLite. Side-effecting tools enforce the playbook rules in code and pause with `interrupt()`. Approving resumes the same thread, including after a server restart.
- Every event is saved to SQLite. The mission room rebuilds itself by replaying events, so a page reload shows the same feed, map, brief, path and pending approvals. The future steps and the brief are stored in `path_step` and `mission_brief`; every change to them is also an event.
- A heartbeat checks each active mission. If nothing changed it records "Checked. Nothing new." and makes no model call.

See `docs/superpowers/specs/` for the design and `docs/superpowers/plans/` for the build plan.

## Tests and scripts

```bash
npm test                 # unit and API tests (no network, no credits)
npx tsc --noEmit
npm run live-check       # one real Crustdata and one real Exa call (needs .env)
scripts/serve-smoke.sh fresh   # production build on :3100 with a throwaway database
npx tsx scripts/rehearsal.ts   # drives the whole demo in a real browser (spends credits)
```

## Known limits

- One seller, no login. All missions share one playbook.
- Provider calls spend real credits. Keep rehearsals short.
- LinkedIn comments cannot be automated through HeyReach, so they stay tasks. Touches wait for the sending window (weekdays 9 to 6 in `LOKI_LINKEDIN_TZ`; set `LOKI_LINKEDIN_ANYTIME=1` for demos). HeyReach skips a profile that is already in a list, so a second touch to the same test profile needs a fresh test profile or a manual removal in HeyReach.
- There are no placeholder tools for a CRM or an outside sequencer. When one is connected, its real tool is added then.
- If you write to Loki, or a staged signal arrives, while an approval is waiting, Loki sets that draft aside (marked as paused in the feed) and reconsiders. Approve first if you want the email to go out.
- A seller correction shows what the seller prefers. It does not show that a strategy performs better.
