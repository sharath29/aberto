import { env } from "@/lib/env";
import { createHeyReachClient, type HeyReachClient, type HeyReachSchedule } from "@/providers/heyreach";
import { ProviderError } from "@/providers/crustdata";
import { getResource, saveResource } from "@/store/linkedin";
import { buildSequence, campaignName, SEQUENCE_VERSION, validateSequence, type TouchType } from "./sequences";

export interface TouchCampaign {
  listId: number;
  campaignId: number;
}

const inflight = new Map<string, Promise<TouchCampaign>>();

function buildSchedule(): HeyReachSchedule {
  const anytime = env.linkedinAnytime;
  return {
    dailyStartTime: anytime ? "00:00:00" : "09:00:00",
    dailyEndTime: anytime ? "24:00:00" : "18:00:00",
    timeZoneId: env.linkedinTz,
    enabledMonday: true,
    enabledTuesday: true,
    enabledWednesday: true,
    enabledThursday: true,
    enabledFriday: true,
    enabledSaturday: anytime,
    enabledSunday: anytime,
  };
}

async function pickAccountIds(client: HeyReachClient): Promise<number[]> {
  if (env.linkedinAccountIds.length) return env.linkedinAccountIds;
  const connected = (await client.listAccounts()).filter((account) => account.connected !== false);
  if (!connected.length) throw new ProviderError("heyreach", "no LinkedIn account is connected in HeyReach");
  return [connected[0]!.id];
}

/**
 * The list and campaign behind a touch type are Loki's own plumbing: created on first use, remembered,
 * and never shown to the seller. A failed start keeps what exists so the next touch only retries the start.
 */
export function ensureTouchCampaign(type: TouchType, client: HeyReachClient = createHeyReachClient()): Promise<TouchCampaign> {
  const key = `campaign:${type}:v${SEQUENCE_VERSION}`;
  const saved = getResource(key);
  if (saved?.started && saved.list_id && saved.campaign_id) return Promise.resolve({ listId: saved.list_id, campaignId: saved.campaign_id });
  const pending = inflight.get(key);
  if (pending) return pending;

  const work = (async () => {
    let listId = saved?.list_id ?? null;
    let campaignId = saved?.campaign_id ?? null;
    if (!listId || !campaignId) {
      const sequence = buildSequence(type);
      const problems = validateSequence(sequence);
      if (problems.length) throw new Error(`The LinkedIn sequence is invalid: ${problems.join("; ")}`);
      const accountIds = await pickAccountIds(client);
      listId = await client.createList(campaignName(type));
      campaignId = await client.createCampaign({ name: campaignName(type), listId, accountIds, schedule: buildSchedule(), sequence });
      saveResource(key, { list_id: listId, campaign_id: campaignId, version: SEQUENCE_VERSION, started: false });
    }
    await client.startCampaign(campaignId);
    saveResource(key, { list_id: listId, campaign_id: campaignId, version: SEQUENCE_VERSION, started: true });
    return { listId, campaignId };
  })().finally(() => inflight.delete(key));

  inflight.set(key, work);
  return work;
}

/** Webhooks need a public address. Without one, status updates simply do not arrive. */
export async function ensureWebhooks(client: HeyReachClient = createHeyReachClient()): Promise<void> {
  if (!env.publicUrl || !env.heyreachWebhookSecret) return;
  const key = `webhooks:${env.publicUrl}`;
  if (getResource(key)) return;
  await client.registerWebhooks(`${env.publicUrl}/api/webhooks/heyreach?secret=${encodeURIComponent(env.heyreachWebhookSecret)}`);
  saveResource(key, { list_id: null, campaign_id: null, version: SEQUENCE_VERSION, started: true });
}
