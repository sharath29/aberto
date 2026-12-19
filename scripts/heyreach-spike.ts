/* Checks every HeyReach call Loki makes against the real API, so the few guesses in the code can be confirmed or corrected.
   Needs HEYREACH_API_KEY. Usage:
     npx tsx scripts/heyreach-spike.ts            read-only: key, accounts; creates DRAFT spike campaigns and prints their stored steps
     npx tsx scripts/heyreach-spike.ts --send     also starts one, adds your test profile as a lead, and watches its status
   Needs LOKI_LINKEDIN_TEST_PROFILE for --send. Spike campaigns are named "loki-spike-*" so you can delete them in HeyReach afterwards. */
import { createHeyReachClient } from "../src/providers/heyreach";
import { buildSequence, validateSequence, FIELD, type TouchType } from "../src/linkedin/sequences";

const send = process.argv.includes("--send");
const key = process.env.HEYREACH_API_KEY;
if (!key) throw new Error("Set HEYREACH_API_KEY first.");
const base = process.env.HEYREACH_BASE_URL ?? "https://api.heyreach.io/api/public";
const client = createHeyReachClient();
const line = (label: string, value: unknown) => console.log(`${label.padEnd(34)} ${typeof value === "string" ? value : JSON.stringify(value)}`);

const check = await fetch(`${base}/auth/CheckApiKey`, { headers: { "X-API-KEY": key } });
line("1. API key accepted", `HTTP ${check.status}`);

const accounts = await client.listAccounts();
line("2. LinkedIn accounts", accounts.map((a) => `${a.id} ${a.name} connected=${a.connected}`));
const sender = accounts.find((a) => a.connected !== false);
if (!sender) throw new Error("No connected LinkedIn account. Connect one in HeyReach first.");

const schedule = { dailyStartTime: "00:00:00", dailyEndTime: "24:00:00", timeZoneId: "Etc/UTC", enabledMonday: true, enabledTuesday: true, enabledWednesday: true, enabledThursday: true, enabledFriday: true, enabledSaturday: true, enabledSunday: true };
const created: Record<string, { listId: number; campaignId: number }> = {};
for (const type of ["connect", "connect_followup", "message"] as TouchType[]) {
  const sequence = buildSequence(type);
  const problems = validateSequence(sequence);
  if (problems.length) throw new Error(`Our own sequence for ${type} is invalid: ${problems.join("; ")}`);
  const listId = await client.createList(`loki-spike-${type}`);
  const campaignId = await client.createCampaign({ name: `loki-spike-${type}`.slice(0, 50), listId, accountIds: [sender.id], schedule, sequence });
  created[type] = { listId, campaignId };
  line(`3. draft created: ${type}`, `list ${listId}, campaign ${campaignId}`);
  line("   stored sequence", await client.getCampaignSequence(campaignId));
}
console.log("\nCheck: in each stored sequence, is the follow-up MESSAGE under the branch Loki calls ACCEPTED_BRANCH?");
console.log("If it sits under the other branch, flip ACCEPTED_BRANCH in src/linkedin/sequences.ts.\n");

if (send) {
  const profile = process.env.LOKI_LINKEDIN_TEST_PROFILE;
  if (!profile) throw new Error("Set LOKI_LINKEDIN_TEST_PROFILE to your own test profile URL for --send.");
  const { campaignId, listId } = created.connect_followup!;
  try {
    await client.startCampaign(campaignId);
    line("4. campaign started", "ok");
  } catch (error) {
    line("4. campaign start FAILED", String(error));
  }
  await client.addLeadToList(listId, { firstName: "Loki", lastName: "Spike", profileUrl: profile, customFields: { [FIELD.note]: "Hi {{firstName}}, this is a Loki test note.", [FIELD.followup]: "Loki test follow-up.", [FIELD.touch]: "spike" } });
  line("5. test lead added", profile);
  console.log("\nNow open the campaign in HeyReach and confirm the pending connection note reads \"Hi ..., this is a Loki test note.\"");
  console.log("That proves per-person text works through custom fields. Also note whether the lead was picked up from the list on its own.");
}
