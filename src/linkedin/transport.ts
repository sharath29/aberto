import { env } from "@/lib/env";
import { createHeyReachClient, heyreachReady, type HeyReachClient } from "@/providers/heyreach";
import { appendEvent } from "@/store/events";
import { createTouch, updateTouchStatus } from "@/store/linkedin";
import { getStakeholder } from "@/store/people";
import { ensureTouchCampaign, ensureWebhooks } from "./resources";
import { FIELD, validateTouchText, type TouchType } from "./sequences";

/** True only with a HeyReach key and a test profile to aim at. */
export const linkedinTransportReady = () => heyreachReady() && !!env.linkedinTestProfile;

export interface QueueTouchInput {
  missionId: string;
  stakeholderId: string;
  touchType: TouchType;
  note?: string;
  followup?: string;
  message?: string;
}

/**
 * Hands one approved touch to HeyReach. Like email, it is aimed at the seller's own test profile,
 * never at the prospect, and it is "queued" until HeyReach reports it went out.
 */
export async function queueLinkedInTouch(input: QueueTouchInput, deps: { client?: HeyReachClient } = {}): Promise<{ touchId: string; sentTo: string }> {
  if (!linkedinTransportReady()) throw new Error("LinkedIn is not set up yet.");
  const person = getStakeholder(input.stakeholderId);
  if (!person) throw new Error("There is no person to contact.");

  const { touchType, note, followup, message } = input;
  const problem = validateTouchText(touchType, { note, followup, message });
  if (problem) throw new Error(problem);

  const client = deps.client ?? createHeyReachClient();
  const { listId, campaignId } = await ensureTouchCampaign(touchType, client);
  try {
    await ensureWebhooks(client);
  } catch (error) {
    console.error("could not register LinkedIn webhooks", error);
  }

  const touch = createTouch({
    mission_id: input.missionId,
    stakeholder_id: person.id,
    touch_type: touchType,
    target_url: env.linkedinTestProfile,
    intended_url: person.profile_url,
    note: note ?? null,
    followup: followup ?? null,
    message: message ?? null,
    campaign_id: campaignId,
  });

  const [firstName, ...rest] = person.name.split(/\s+/);
  const customFields: Record<string, string> = { [FIELD.touch]: touch.id };
  if (note) customFields[FIELD.note] = note;
  if (followup) customFields[FIELD.followup] = followup;
  if (message) customFields[FIELD.message] = message;
  try {
    await client.addLeadToList(listId, { firstName: firstName ?? "", lastName: rest.join(" "), profileUrl: env.linkedinTestProfile, customFields });
  } catch (error) {
    updateTouchStatus(touch.id, "failed");
    throw error;
  }

  appendEvent(input.missionId, "linkedin.touch", { touchId: touch.id, stakeholderId: person.id, name: person.name, status: "queued", label: "Queued" });
  return { touchId: touch.id, sentTo: env.linkedinTestProfile };
}
