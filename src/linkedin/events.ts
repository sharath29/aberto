import { appendEvent } from "@/store/events";
import { findOpenTouchByUrl, updateTouchStatus, type LinkedInTouch, type TouchStatus } from "@/store/linkedin";
import { getStakeholder } from "@/store/people";
import { advanceRelationship } from "@/store/relationship";

export const TOUCH_LABELS: Record<TouchStatus, string> = {
  queued: "Queued",
  connection_sent: "Connection request sent",
  connected: "Connected",
  messaged: "Follow-up sent",
  replied: "Replied",
  failed: "Failed",
};

type Kind = "connection_sent" | "accepted" | "message_sent" | "reply";

const KINDS: Record<string, Kind> = {
  connectionrequestsent: "connection_sent",
  connectionrequestaccepted: "accepted",
  messagesent: "message_sent",
  linkedinmessagesent: "message_sent",
  messagereplyreceived: "reply",
  everymessagereplyreceived: "reply",
  linkedinmessagereceived: "reply",
};

const kindOf = (payload: any): Kind | null => {
  const raw = String(payload?.eventType ?? payload?.event_type ?? payload?.event ?? "");
  return KINDS[raw.toLowerCase().replace(/[^a-z]/g, "")] ?? null;
};

const leadUrl = (payload: any): string | null => payload?.lead?.profileUrl ?? payload?.lead?.profile_url ?? payload?.leadProfileUrl ?? payload?.linkedin_url ?? payload?.linkedInUrl ?? null;

const replyText = (payload: any): string =>
  payload?.message?.body ?? payload?.message?.text ?? payload?.messageText ?? payload?.lastMessage?.body ?? payload?.recent_messages?.[0]?.message ?? "(a reply arrived; open LinkedIn to read it)";

function setStatus(touch: LinkedInTouch, status: TouchStatus): void {
  updateTouchStatus(touch.id, status);
  const person = getStakeholder(touch.stakeholder_id);
  appendEvent(touch.mission_id, "linkedin.touch", { touchId: touch.id, stakeholderId: touch.stakeholder_id, name: person?.name ?? "", status, label: TOUCH_LABELS[status] });
}

/** Applies one HeyReach webhook to the touch it belongs to. Unknown events and unknown profiles are ignored. */
export function applyHeyReachEvent(payload: unknown): { handled: boolean; touchId?: string } {
  const kind = kindOf(payload);
  const url = leadUrl(payload);
  if (!kind || !url) return { handled: false };
  const touch = findOpenTouchByUrl(url);
  if (!touch) return { handled: false };

  if (kind === "connection_sent") {
    setStatus(touch, "connection_sent");
    advanceRelationship(touch.stakeholder_id, "contacted", touch.mission_id);
  } else if (kind === "accepted") {
    setStatus(touch, "connected");
  } else if (kind === "message_sent") {
    setStatus(touch, "messaged");
  } else {
    setStatus(touch, "replied");
    advanceRelationship(touch.stakeholder_id, "replied", touch.mission_id);
    const person = getStakeholder(touch.stakeholder_id);
    appendEvent(touch.mission_id, "reply.linkedin", { from: person?.name ?? "", text: replyText(payload), via: "your test profile", touchId: touch.id });
  }
  return { handled: true, touchId: touch.id };
}
