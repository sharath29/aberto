import { Binoculars, Bookmark, Buildings, ChatCircleText, ClockCounterClockwise, EnvelopeSimple, FlagCheckered, Handshake, HandPointing, Info, LinkedinLogo, MagnifyingGlass, PaperPlaneTilt, PhoneCall, Repeat, ShareNetwork, Sparkle, Trophy, Warning, Broadcast } from "@phosphor-icons/react";
import { GmailIcon, LinkedInIcon } from "@/components/ui/BrandIcons";
import { cn } from "@/lib/cn";
import { fmtDay, fmtWhen } from "@/lib/dates";
import type { PathNode } from "@/lib/path-model";

/** How a moment on the path looks, shared by the road and the timeline so the two never drift apart. */
export type NodeIcon = typeof Info;

/** Each kind of moment has its own mark, drawn in the duotone set so the road reads at a glance. */
export const NODE_ICONS: Record<string, NodeIcon> = {
  research: MagnifyingGlass, email: EnvelopeSimple, linkedin: LinkedinLogo, call: PhoneCall, meeting: Handshake, watch: Binoculars,
  signal: Broadcast, reply: ChatCircleText, setback: Warning, win: Trophy, info: Info, close: FlagCheckered, here: Binoculars,
  approval: PaperPlaneTilt, question: ChatCircleText, scope: Bookmark, suggestion: Buildings, earlier: ClockCounterClockwise, planning: Sparkle, outreach: Repeat, intro: ShareNetwork, task: HandPointing,
};

/**
 * The channel a row is about, when it is about one: an email or LinkedIn touch, a sequence that reaches the person on one channel, or a task or
 * approval whose own words name the channel ("Warm up Nathan on LinkedIn", "Approve: Email to Priya"). Those rows wear that channel's logo.
 */
export function channelOf(n: PathNode): "email" | "linkedin" | null {
  if (n.skeleton) return null;
  if (n.kind === "email" || n.kind === "linkedin") return n.kind;
  if (n.kind === "outreach") return n.channels?.length === 1 ? n.channels[0]! : null;
  if (n.kind === "task" || n.kind === "approval") {
    const words = `${n.title} ${n.detail ?? ""}`;
    if (/\blinkedin\b/i.test(words)) return "linkedin";
    if (/\be-?mail(s|ed)?\b/i.test(words)) return "email";
  }
  return null;
}

/** The mark a row carries: its channel's logo when it has one, else the mark for its kind. */
export function nodeIcon(n: PathNode): NodeIcon {
  const ch = channelOf(n);
  if (ch) return (ch === "email" ? GmailIcon : LinkedInIcon) as unknown as NodeIcon;
  return NODE_ICONS[n.kind] ?? Info;
}

export function nodeSurface(n: PathNode): string {
  if (n.skeleton) return "shimmer border-2 border-dashed border-fg/15";
  if (n.kind === "earlier") return "border-2 border-dotted border-fg/35 bg-surface text-muted";
  // A logo keeps its own colours, so it sits on white: ringed in green when it happened, in the brand colour when it needs the seller.
  if (channelOf(n) && n.phase === "past") return "bg-surface ring-2 ring-hypothesis/40";
  if (channelOf(n) && n.phase === "now") return "bg-surface ring-2 ring-brand";
  if (n.phase === "past") {
    if (n.tone === "setback") return "bg-blocker text-white";
    if (n.tone === "win") return "bg-confirmed text-white";
    if (n.tone === "signal") return "bg-signal/15 text-signal ring-1 ring-signal/30";
    return "bg-tile text-hypothesis ring-1 ring-hypothesis/25";
  }
  if (n.phase === "now") return n.kind === "here" ? "bg-surface text-hypothesis ring-2 ring-hypothesis" : "bg-brand text-white";
  if (n.phase === "close") return n.outcome === "won" ? "bg-confirmed text-white" : n.outcome === "lost" ? "bg-muted text-white" : "border-2 border-dashed border-fg/45 bg-surface text-fg/80";
  if (n.tone === "proposal") return "border-2 border-dashed border-signal bg-signal/10 text-signal";
  return cn("border-2 border-dashed bg-surface", n.tone === "signal" ? "border-signal/70 text-signal" : "border-fg/40 text-fg/80");
}

const KIND_WORD: Record<string, string> = { signal: "Signal", setback: "Setback", win: "Win", reply: "Reply", meeting: "Meeting" };

export function nodeEyebrow(n: PathNode): { text: string; cls: string } {
  if (n.kind === "earlier") return { text: "EARLIER", cls: "text-muted" };
  if (n.phase === "now") return { text: n.kind === "here" ? "NOW" : "NEEDS YOU", cls: n.tone === "needs" ? "text-brand" : "text-muted" };
  if (n.phase === "close") return { text: n.outcome ? "THE DEAL IS CLOSED" : n.at ? `TARGET ${fmtDay(n.at).toUpperCase()}` : "THE FINISH", cls: "text-muted" };
  const when = n.at ? (n.phase === "past" ? fmtDay(n.at) : fmtWhen(n.at)) : "";
  const waiting = n.phase === "ahead" && !n.at;
  const word =
    n.tone === "proposal" ? "Aberto suggests"
    : n.phase === "past" ? KIND_WORD[n.kind]
    : n.kind === "outreach" ? (n.note ? "Sequence paused" : "Sequence")
    : n.owner === "seller" ? "Your task"
    : n.kind === "watch" ? "Signal watch"
    : waiting ? "Waits for"
    : undefined;
  // A task waiting on something has no date to show; what it waits for is the label's second line.
  const text = [word, waiting && n.kind !== "outreach" ? "" : when].filter(Boolean).join(" · ");
  return { text: text.toUpperCase(), cls: n.tone === "setback" ? "text-blocker" : n.tone === "signal" || n.tone === "proposal" ? "text-signal" : "text-muted" };
}


/** The short label for a row: what kind of thing it is, without the date. */
export function nodeTag(n: PathNode): { text: string; cls: string } | null {
  if (n.kind === "here" || n.kind === "earlier" || n.skeleton) return null;
  if (n.phase === "now") return { text: "Needs you", cls: "text-brand" };
  if (n.phase === "close") return n.outcome ? { text: "Deal closed", cls: "text-muted" } : null;
  if (n.tone === "proposal") return { text: "Aberto suggests", cls: "text-signal" };
  if (n.phase === "past") return n.tone === "setback" ? { text: "Setback", cls: "text-blocker" } : n.tone === "signal" ? { text: "Signal", cls: "text-signal" } : n.tone === "win" ? { text: "Win", cls: "text-confirmed" } : n.kind === "meeting" ? { text: "Meeting", cls: "text-muted" } : null;
  if (n.kind === "outreach") return n.toApprove ? { text: "Sequence · new messages to approve", cls: "text-signal" } : { text: n.note ? "Sequence paused" : "Sequence", cls: "text-muted" };
  if (n.owner === "seller") return { text: "Your task", cls: "text-hypothesis" };
  if (n.kind === "watch") return { text: "Signal watch", cls: "text-signal" };
  return null;
}

/** The date column of a row. */
export function nodeWhen(n: PathNode): string {
  if (n.phase === "now") return "Today";
  if (n.phase === "close") return n.at ? fmtDay(n.at) : "The end";
  if (!n.at) return n.phase === "ahead" ? "When ready" : "";
  return n.phase === "past" ? fmtDay(n.at) : fmtWhen(n.at);
}
