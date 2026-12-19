"use client";

import { useEffect, useState } from "react";
import { ArrowCounterClockwise, Pause, Play, X } from "@phosphor-icons/react";
import { replayStepMs, replayWhen, type ReplayFrame } from "./graph-style";

export interface Replay {
  /** The frame on screen, or null when the replay is off and the whole graph shows. */
  at: number | null;
  playing: boolean;
  play: () => void;
  pause: () => void;
  seek: (frame: number) => void;
  stop: () => void;
}

/** Steps through `count` frames, one every replayStepMs. It stops on the last frame and stays there until it is closed. */
export function useReplay(count: number): Replay {
  const [frame, setFrame] = useState<number | null>(null);
  const [playing, setPlaying] = useState(false);
  // A refetch can leave fewer frames than before: hold the replay on the last one rather than past it.
  const at = frame === null || count === 0 ? null : Math.min(frame, count - 1);

  useEffect(() => {
    if (!playing || at === null) return;
    const t = setTimeout(() => {
      const next = at + 1;
      setFrame(next);
      if (next >= count - 1) setPlaying(false);
    }, replayStepMs(count));
    return () => clearTimeout(t);
  }, [playing, at, count]);

  return {
    at,
    playing,
    play: () => {
      if (count === 0) return;
      // From the start, unless it was paused partway through.
      setFrame((f) => (f === null || f >= count - 1 ? 0 : f));
      setPlaying(count > 1);
    },
    pause: () => setPlaying(false),
    seek: (f) => {
      setPlaying(false);
      setFrame(f);
    },
    stop: () => {
      setPlaying(false);
      setFrame(null);
    },
  };
}

/**
 * The bar over the big graph that replays how Aberto learned what it knows: play or pause, a slider to step through by hand, and
 * what each step was ("Found Priya Nair · Dec 19, 9:02 AM").
 */
export function ReplayBar({ frames, replay }: { frames: ReplayFrame[]; replay: Replay }) {
  const { at, playing } = replay;
  const count = frames.length;
  const done = at !== null && at >= count - 1 && !playing;
  const step = at === null ? null : frames[at]?.step;
  const button = "flex h-9 shrink-0 items-center gap-2 rounded-full bg-white/10 px-3.5 text-[13px] font-medium text-[#f2f1f8] transition-colors duration-200 hover:bg-white/[0.16] active:scale-[0.97]";

  if (at === null || !step) {
    return (
      <div className="flex h-9 items-center gap-3">
        <button type="button" onClick={replay.play} className={button}>
          <Play size={13} weight="fill" aria-hidden="true" />
          Play timeline
        </button>
        <span className="truncate text-xs text-[#8e8ca8]">Build the graph in the order Aberto learned it, step by step</span>
      </div>
    );
  }

  return (
    <div className="flex h-9 items-center gap-3">
      <button type="button" onClick={playing ? replay.pause : replay.play} aria-label={playing ? "Pause the timeline" : done ? "Play the timeline again" : "Play the timeline"} className={`${button} w-9 justify-center px-0`}>
        {playing ? <Pause size={14} weight="fill" aria-hidden="true" /> : done ? <ArrowCounterClockwise size={14} weight="bold" aria-hidden="true" /> : <Play size={13} weight="fill" aria-hidden="true" />}
      </button>
      <input
        type="range"
        min={0}
        max={Math.max(0, count - 1)}
        step={1}
        value={at}
        onChange={(e) => replay.seek(Number(e.target.value))}
        aria-label="Step in the timeline"
        aria-valuetext={`Step ${at + 1} of ${count}: ${step.label}`}
        className="w-36 shrink-0 cursor-pointer accent-[#b6afff] sm:w-48"
      />
      <p className="min-w-0 flex-1 truncate text-xs text-[#c9c7d9]" aria-live={playing ? "off" : "polite"}>
        <span className="font-medium text-[#f2f1f8]">{step.label}</span>
        <span className="text-[#8e8ca8]"> · {replayWhen(step.at)} · {at + 1} of {count}</span>
      </p>
      <button type="button" onClick={replay.stop} aria-label="Close the timeline and show the whole graph" className={`${button} w-9 justify-center px-0`}>
        <X size={14} weight="bold" aria-hidden="true" />
      </button>
    </div>
  );
}
