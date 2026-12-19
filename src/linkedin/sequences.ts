/** connect: a request with a note. connect_plain: a request with no note (still likes a recent post first). connect_followup: a note, and a message once they accept. message: to someone already connected. */
export type TouchType = "connect" | "connect_plain" | "connect_followup" | "message";

export interface SequenceNode {
  nodeType: string;
  unconditionalNode?: SequenceNode;
  conditionalNode?: SequenceNode;
  actionDelay?: number;
  actionDelayUnit?: "HOUR" | "DAY";
  payload?: Record<string, unknown>;
}

/** Bumping this makes Loki create a fresh hidden campaign; running ones keep their old steps. */
export const SEQUENCE_VERSION = 1;

/** The per-person text lives on each lead, so one fixed sequence can carry any message. */
export const FIELD = { note: "loki_note", followup: "loki_followup", message: "loki_message", touch: "loki_touch" } as const;

/** Which branch of a connection check is taken once the person is connected. Confirm with scripts/heyreach-spike.ts. */
export const ACCEPTED_BRANCH = "conditionalNode" as const;
const OTHER_BRANCH = "unconditionalNode" as const;

const BOTH_BRANCHES = new Set(["CONNECTION_REQUEST", "CHECK_IS_CONNECTION", "CHECK_IS_OPEN_PROFILE"]);
const NOTE_LIMIT = 300;
const MESSAGE_LIMIT = 8000;

export const campaignName = (type: TouchType) => `loki-${type.replace("_", "-")}-v${SEQUENCE_VERSION}`;

const end = (): SequenceNode => ({ nodeType: "END" });

const followUpMessage = (field: string, thanks: string): SequenceNode => ({
  nodeType: "MESSAGE",
  actionDelay: 1,
  actionDelayUnit: "DAY",
  payload: { messages: [`{{${field}}}`], fallbackMessage: thanks },
  unconditionalNode: end(),
});

const connectionRequest = (whenAccepted: SequenceNode, withNote = true): SequenceNode => ({
  nodeType: "CONNECTION_REQUEST",
  actionDelay: 0,
  actionDelayUnit: "HOUR",
  // With no note the request carries no message at all, so it goes as a plain request.
  payload: withNote ? { messages: [`{{${FIELD.note}}}`], fallbackMessage: "Hi {{firstName}}, I would like to connect.", toBeWithdrawnAfterDays: 21 } : { toBeWithdrawnAfterDays: 21 },
  [ACCEPTED_BRANCH]: whenAccepted,
  [OTHER_BRANCH]: end(),
});

export function buildSequence(type: TouchType): SequenceNode {
  if (type === "message") {
    return {
      nodeType: "CHECK_IS_CONNECTION",
      [ACCEPTED_BRANCH]: { ...followUpMessage(FIELD.message, "Hi {{firstName}}"), actionDelay: 0 },
      [OTHER_BRANCH]: end(),
    };
  }
  const afterConnect = type === "connect_followup" ? followUpMessage(FIELD.followup, "Thanks for connecting, {{firstName}}.") : end();
  return {
    nodeType: "VIEW_PROFILE",
    unconditionalNode: {
      nodeType: "LIKE_POST",
      actionDelay: 1,
      actionDelayUnit: "HOUR",
      payload: { reactionType: "LIKE", reactBefore: "MONTH1", skipDelayIfCannotLike: true },
      unconditionalNode: connectionRequest(afterConnect, type !== "connect_plain"),
    },
  };
}

/** Checks a sequence against HeyReach's documented rules. Returns the problems found, empty when valid. */
export function validateSequence(node: SequenceNode | undefined, path = "sequence"): string[] {
  if (!node) return [`${path}: every path must end with END`];
  const errors: string[] = [];
  if (node.nodeType === "START") errors.push(`${path}: the START node is implicit, leave it out`);
  if (node.nodeType === "END") {
    if (node.unconditionalNode || node.conditionalNode) errors.push(`${path}: END must be the last node`);
    return errors;
  }
  if (node.actionDelay !== undefined && (node.actionDelay < 0 || node.actionDelay > 100)) errors.push(`${path}: delay must be between 0 and 100`);
  const payload = node.payload as { messages?: string[]; fallbackMessage?: string } | undefined;
  if (node.nodeType === "CONNECTION_REQUEST") {
    for (const message of payload?.messages ?? []) if (message.length > NOTE_LIMIT) errors.push(`${path}: a connection note is longer than ${NOTE_LIMIT} characters`);
    const usesVariable = (payload?.messages ?? []).some((message) => message.includes("{{"));
    if (usesVariable && !payload?.fallbackMessage) errors.push(`${path}: a fallback message is required when a variable is used`);
    if ((payload?.fallbackMessage ?? "").length > NOTE_LIMIT) errors.push(`${path}: the fallback note is longer than ${NOTE_LIMIT} characters`);
  }
  if (node.nodeType === "MESSAGE") {
    for (const message of payload?.messages ?? []) if (message.length > MESSAGE_LIMIT) errors.push(`${path}: a message is longer than ${MESSAGE_LIMIT} characters`);
  }
  if (BOTH_BRANCHES.has(node.nodeType)) {
    if (!node.unconditionalNode || !node.conditionalNode) errors.push(`${path}: ${node.nodeType} needs both branches`);
    errors.push(...validateSequence(node.unconditionalNode, `${path} > ${node.nodeType}.unconditional`));
    errors.push(...validateSequence(node.conditionalNode, `${path} > ${node.nodeType}.conditional`));
  } else {
    errors.push(...validateSequence(node.unconditionalNode, `${path} > ${node.nodeType}`));
  }
  return errors;
}

export const LIMITS = { note: NOTE_LIMIT, message: MESSAGE_LIMIT } as const;

/** Returns what is wrong with the text of a touch, or null when it can go. Used before asking the seller to approve it. */
export function validateTouchText(type: TouchType, text: { note?: string; followup?: string; message?: string }): string | null {
  if (type !== "message" && type !== "connect_plain") {
    if (!text.note?.trim()) return "A connection note is required.";
    if (text.note.length > NOTE_LIMIT) return `A connection note can be at most ${NOTE_LIMIT} characters; this one is ${text.note.length}.`;
  }
  if (type === "connect_followup" && !text.followup?.trim()) return "This touch needs the follow-up text to send once they connect.";
  if (type === "message" && !text.message?.trim()) return "A message is required.";
  for (const value of [text.followup, text.message]) {
    if (value && value.length > MESSAGE_LIMIT) return `A LinkedIn message can be at most ${MESSAGE_LIMIT} characters.`;
  }
  return null;
}
