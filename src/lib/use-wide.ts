import { useSyncExternalStore } from "react";

function useMedia(query: string): boolean {
  const subscribe = (onChange: () => void) => {
    const m = window.matchMedia(query);
    m.addEventListener("change", onChange);
    return () => m.removeEventListener("change", onChange);
  };
  return useSyncExternalStore(subscribe, () => window.matchMedia(query).matches, () => false);
}

/**
 * True on a screen wide enough for Aberto's chat to sit beside the room (1024px). Used where the same content belongs in different
 * places by width, so it is rendered once, in the right place, and never twice (a hidden copy would still be in the page, with the same ids).
 */
export const useIsWide = (): boolean => useMedia("(min-width: 1024px)");

/** True on a screen wide enough for the chat, the timeline and the selected task side by side (1280px). */
export const useIsXWide = (): boolean => useMedia("(min-width: 1280px)");
