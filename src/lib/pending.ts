import type { MissionView } from "./mission-state";
import { buildPath, playToApprove, proposals, sequencesToApprove } from "./path-model";
import { fmtDay } from "./dates";

/** A window event that tells the header to recount what needs the seller, so its badge changes at once. */
export const PENDING_CHANGED = "pending:changed";

/** One thing waiting on the seller in a mission, in the words the path shows for it. */
export interface PendingItem {
  /** The key of the matching row on the mission's path, so a link can open that row. */
  key: string;
  kind: "play" | "approval" | "task" | "sequence" | "proposal" | "question" | "scope" | "suggestion";
  title: string;
  detail?: string | null;
  person?: string | null;
}

/**
 * Everything in a mission that needs the seller, once: approvals and tasks Aberto is waiting on, a question it asked, messages it has
 * written for them to approve, and changes it proposed to the plan. Same things the mission's "needs you" badge counts.
 */
export function pendingItems(view: MissionView): PendingItem[] {
  if (view.status === "closed") return [];
  const items: PendingItem[] = [];
  // The one approval for the account's whole play comes first.
  const play = playToApprove(view);
  if (play) {
    const parts = [`${play.sequences} ${play.sequences === 1 ? "sequence" : "sequences"}`, `${play.messages} ${play.messages === 1 ? "message" : "messages"}`, play.tasksForYou ? `${play.tasksForYou} ${play.tasksForYou === 1 ? "task" : "tasks"} for you` : null];
    items.push({ key: "play", kind: "play", title: `Approve the play for ${view.mission?.company ?? "this account"}`, detail: parts.filter(Boolean).join(" · "), person: null });
  }
  const nodes = buildPath(view);
  for (const n of nodes) {
    if (n.phase !== "now" || n.kind === "here") continue;
    const kind: PendingItem["kind"] = n.kind === "approval" ? "approval" : n.kind === "task" ? "task" : n.kind === "question" ? "question" : n.kind === "scope" ? "scope" : "suggestion";
    items.push({ key: n.key, kind, title: n.title, detail: n.detail ?? null, person: n.person ?? null });
  }
  for (const s of proposals(view)) {
    items.push({ key: `s-${s.parent_id ?? s.id}`, kind: "proposal", title: s.proposal?.kind === "add" ? `Add “${s.title}” to the plan?` : `Change to “${s.title}”`, detail: s.proposal?.why ?? null, person: s.person });
  }
  for (const { cadence, waiting, total, first } of sequencesToApprove(view)) {
    const start = first.at ? `starts ${fmtDay(first.at)}` : null;
    items.push({ key: `s-${cadence.id}`, kind: "sequence", title: `Approve the new messages for ${cadence.person ?? "them"}`, detail: [`${total} ${total === 1 ? "message" : "messages"} written`, waiting < total ? `${waiting} to approve` : null, start].filter(Boolean).join(" · "), person: cadence.person });
  }
  return items;
}

