import type { MissionStatus } from "@/types";

export const STATUS_WORDS: Record<MissionStatus, string> = {
  working: "Working",
  awaiting_seller: "Waiting for you",
  awaiting_signal: "Watching for signals",
  scheduled: "Follow-up scheduled",
  paused: "Paused",
  milestone: "Milestone reached",
  closed: "Deal closed",
};

export const STATUS_DOT: Record<MissionStatus, string> = { working: "bg-hypothesis", awaiting_seller: "bg-signal", awaiting_signal: "bg-mist", scheduled: "bg-mist", paused: "bg-mist", milestone: "bg-confirmed", closed: "bg-confirmed" };

export function timeAgo(iso: string, now: number = Date.now()): string {
  const s = Math.max(0, Math.round((now - new Date(iso).getTime()) / 1000));
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  return `${Math.floor(s / 86400)} d ago`;
}
