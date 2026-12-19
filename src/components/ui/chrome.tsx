"use client";

import { createContext, useContext } from "react";
import type { MissionStatus } from "@/types";

export type RoomView = "brief" | "orbit" | "play";

/** What the mission room tells the page header, so the header can say where you are and carry the one control that switches views. */
export interface MissionChrome {
  missionId: string;
  company: string;
  logo: string | null;
  status: MissionStatus;
  needsYou: number;
  view: RoomView;
  onView: (v: RoomView) => void;
  onWake: () => void;
  wakeNote: string | null;
}

interface ChromeValue {
  chrome: MissionChrome | null;
  setChrome: (c: MissionChrome | null) => void;
}

export const ChromeContext = createContext<ChromeValue>({ chrome: null, setChrome: () => {} });
export const useChrome = () => useContext(ChromeContext);
