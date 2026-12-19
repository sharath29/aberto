# Demo script (about 3 minutes)

Before you start: run on `next start`, set `NYLAS_GRANT_ID` and `LOKI_TEST_INBOX`, open your test inbox in another tab, and click Demo tools → Reset demo once. Keep the playbook as is. Pick a target company with a public engineering org and rehearse it once so its research is warm.

| Time | You do | The room should show |
|---|---|---|
| 0:00 | Open the Playbook page. Read one line aloud: "I tell it how I sell, once." Show the rule chips. | Three plain-text fields, rule chips settling in under "How you work" |
| 0:20 | Go to Start. Type the company. Click Start mission. | Mission room opens; activity feed fills as Loki searches and finds people |
| 0:50 | Point at the map. | People arrive as hypotheses (dashed rings), a missing role as a ghost node, a plan across the top |
| 1:05 | Click the top person on the map, then "Find work email" (about 30 seconds). Or let Loki do it before it drafts. | A real work email appears with its status, and an "@" badge shows on the map |
| 1:15 | Point at "Needs you". The card shows the real address. Approve the first email. | An approval card citing your own rule; after approval, "Email … sent to your test inbox" and the person's ring becomes contacted |
| 1:45 | (Approve the email before this step.) Open Demo tools → Simulate signal. | A DEMO signal card in the feed. Loki wakes by itself (the heartbeat), not from a button press |
| 2:05 | Point at the map and the "What changed" panel. | An amber ripple on one person, who moves toward the middle. Before and after plans side by side, with the reason, marked DEMO |
| 2:30 | Type "Don't approach executives yet. Remember that for similar accounts." | A card asking: this account only, or future similar accounts? Choose future |
| 2:45 | Start a second mission for another company. | "Applying your preference: …" in the feed, and executives held in the plan |

If something goes wrong: Demo tools → Reset demo returns to a clean start and keeps the playbook and saved preferences. Keep a recorded run as backup.

What to say about honesty: nothing says "sent" unless the email provider confirmed it; staged inputs are always labeled DEMO; the agent calls roles hypotheses, never facts.

## Optional: LinkedIn (needs HeyReach set up)

Before the demo: turn off the "LinkedIn stays with you" chip on the Playbook page and save, set `LOKI_LINKEDIN_TEST_PROFILE`, and set `LOKI_LINKEDIN_ANYTIME=1`.

In the room, ask: "Connect with the top engineer on LinkedIn with a short note and a follow-up." An approval card appears with the connection note (counted against LinkedIn's 300 characters) and the follow-up that goes out once they accept. Approve it. The feed says "Queued", then, when LinkedIn really sends it, "Connection request sent", and the person's ring moves to contacted. Say out loud that nothing is called sent until LinkedIn confirms it.
