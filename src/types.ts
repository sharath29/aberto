export type RelationshipStatus = "identified" | "contacted" | "replied" | "meeting_held" | "confirmed_advocate";
export const RELATIONSHIP_ORDER: RelationshipStatus[] = ["identified", "contacted", "replied", "meeting_held", "confirmed_advocate"];

export type ActionStatus = "planned" | "drafted" | "awaiting_approval" | "approved" | "executed" | "failed" | "paused" | "handed_off" | "queued";
export type MissionStatus = "working" | "awaiting_seller" | "awaiting_signal" | "scheduled" | "paused" | "milestone" | "closed";

/** The two things Aberto asks before it acts. Everything else is covered by the play's one approval. */
export interface Rules {
  /** Aberto's play for an account waits for the seller's approval before anything in it runs. Off, a play starts as soon as it is laid out. */
  approve_play: boolean;
  /** Replies to people who wrote in are drafted for the seller, not sent. */
  approve_replies: boolean;
}

export interface Profile {
  products_text: string;
  icp_text: string;
  playbook_text: string;
  /** Who is writing, so a message can say so: the seller's name, their company, and one line on what the company does. All optional. */
  seller_name?: string;
  seller_company?: string;
  seller_intro?: string;
  rules: Rules;
  updated_at: string;
}

export interface Mission {
  id: string;
  company: string;
  domain: string | null;
  goal: string;
  status: MissionStatus;
  thread_id: string;
  last_checked_at: string | null;
  next_check_at: string | null;
  follow_up_at: string | null;
  follow_up_note: string | null;
  summary: string | null;
  /** The company logo, when a data provider has one. */
  logo_url?: string | null;
  /** When the seller approved the play for this account. Nothing in it runs before that. */
  play_approved_at?: string | null;
  /** Who owns the mission: the signed-in user's id, or "demo" when nobody signs in. */
  user_id?: string;
  created_at: string;
}

export interface Evidence {
  claim: string;
  source_url?: string;
}

export interface Stakeholder {
  id: string;
  mission_id: string;
  name: string;
  title: string | null;
  role_hypothesis: string;
  evidence: Evidence[];
  confidence: "low" | "medium" | "high";
  relationship_status: RelationshipStatus;
  is_missing_role: boolean;
  priority: number;
  prev_priority: number | null;
  profile_url: string | null;
  rationale: string | null;
  email: string | null;
  email_status: string | null;
  email_note: string | null;
  /** A profile photo URL from the people provider, shown on the orbit. */
  photo_url: string | null;
  updated_at: string;
}

export interface PlanStep {
  text: string;
  status: "next" | "queued" | "done" | "held";
}

export interface Plan {
  id: number;
  mission_id: string;
  headline: string;
  steps: PlanStep[];
  reason: string;
  trigger_event_id: number | null;
  created_at: string;
}

export interface LokiEvent {
  seq: number;
  mission_id: string;
  type: string;
  payload: Record<string, unknown>;
  is_demo: boolean;
  processed_at: string | null;
  created_at: string;
}

export interface Action {
  id: string;
  mission_id: string;
  tool_call_id: string;
  tool: string;
  arguments: Record<string, unknown>;
  why: string;
  status: ActionStatus;
  result: Record<string, unknown> | null;
  created_at: string;
  updated_at: string;
}

export interface HumanTask {
  id: string;
  mission_id: string;
  person: string;
  action: string;
  why: string;
  url: string | null;
  suggested_copy: string | null;
  /** The longer how-to: links, order, what to do if something is not as expected. The title and why stay short. */
  details?: string | null;
  status: "open" | "done" | "dismissed" | "deferred";
  created_at: string;
}

export interface SellerMemory {
  id: string;
  scope: "account" | "future";
  kind: string;
  text: string;
  source_mission_id: string | null;
  created_at: string;
}

export type FitVerdict = "strong" | "partial" | "weak" | "unclear";

export interface Fit {
  verdict: FitVerdict;
  reasons: string[];
  alternative: string | null;
  evidence: Evidence[];
  overridden: boolean;
  updated_at: string;
}

/**
 * What a task is. "outreach" is a person's cadence: its touches are the rows below it, each an "email" or "linkedin".
 * The rest are outcomes someone has to bring about.
 */
export type StepKind = "outreach" | "email" | "linkedin" | "intro" | "call" | "meeting" | "watch" | "research" | "task" | "close";
/**
 * scheduled: in the plan and will run. proposed: Aberto wants it, the seller has not said yes. removed: taken out.
 * dismissed: a proposal the seller declined. done: handled. paused: a cadence waiting to resume (an out-of-office).
 * stopped: a cadence that ended before its last touch (they replied, asked to stop, or the task finished).
 */
export type StepState = "scheduled" | "proposed" | "removed" | "dismissed" | "done" | "paused" | "stopped";

/** What Aberto wants to change about a step. The seller answers it; nothing here is applied until they do. */
export interface StepProposal {
  kind: "add" | "change" | "remove" | "restore" | "close";
  why: string;
  patch?: Partial<Pick<PathStep, "title" | "summary" | "detail" | "person" | "at" | "condition" | "kind" | "draft" | "message" | "approval" | "done_when" | "angle">>;
  outcome?: "won" | "lost";
}

/** A message written in full ahead of time: what a touch will send, for the seller to review and approve. */
export interface TouchMessage {
  /** Emails only. */
  subject?: string;
  /** The email body, or a LinkedIn connection note. */
  body: string;
  /** LinkedIn only: sent after they accept. */
  followup?: string;
  /** LinkedIn only: the connection request (the body is its note, or empty for none), or a message to someone who has accepted. */
  kind?: "connect" | "message";
}

/** One step on the path ahead. The past is not stored here: it is the event log, which only grows. */
export interface PathStep {
  id: string;
  mission_id: string;
  kind: StepKind;
  title: string;
  /** One plain sentence the seller can read at a glance. Tasks have one; touches carry their gist in `draft`. */
  summary: string | null;
  /** A sequence's angle: who this person is to the deal, what it leads with and why that should land. Two or three plain sentences. */
  angle: string | null;
  detail: string | null;
  person: string | null;
  /** When it should happen (ISO). Null for the Close step until a target is set. */
  at: string | null;
  /** What it depends on, in words: "only if Priya replies". */
  condition: string | null;
  /** For a touch: a short line saying what it is about, for the timeline. The message itself is `message`. */
  draft: string | null;
  /** Who does it: Aberto, or the seller when it needs a human or a capability Aberto lacks. */
  owner: "agent" | "seller";
  /** How anyone knows the task is finished. */
  done_when: string | null;
  /** A touch belongs to the outreach task that holds its cadence. */
  parent_id: string | null;
  touch_no: number | null;
  /** The touch written out in full. A touch without one is written on the day it comes due. */
  message: TouchMessage | null;
  /** For a touch, what the seller's rules mean for it: it needs their approval, it has it, or it goes out on its own. */
  approval: "needs_approval" | "approved" | "auto" | null;
  /** Why a cadence or touch stopped or paused. */
  stop_reason: string | null;
  why: string;
  state: StepState;
  /** Who last shaped this step. A step the seller touched is theirs: Aberto can only propose changes to it. */
  edited_by: "agent" | "seller";
  proposal: StepProposal | null;
  /** Set on the Close step when the deal ends. */
  outcome: "won" | "lost" | null;
  woken_at: string | null;
  created_at: string;
  updated_at: string;
}

export type BriefBasis = "known" | "inferred" | "unknown";

export interface BriefSection {
  label: string;
  text: string;
  basis: BriefBasis;
  sources?: { title: string; url: string }[];
}

export interface Brief {
  mission_id: string;
  headline: string;
  sections: BriefSection[];
  updated_at: string;
}
