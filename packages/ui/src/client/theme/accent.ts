// The accent color (concept/settings.md, "Appearance"): the bird, focus rings, and small marks.
// Each person picks one per browser, from the tested presets in styles.css. A preset is the
// `data-accent` attribute on <html>; coral, the default, is no attribute. index.html sets the
// attribute before the first paint, so a page never flashes coral while this module loads.
import { ACCENTS } from "@dipper/core/browser";
import { store } from "../data/store.ts";
import { storedChoice, type KeptKey } from "../browser/stored.ts";

/** The presets, in the order Appearance lists them. view.set takes the same ones. */
export { ACCENTS };

/** A person's choice of accent. */
export type Accent = (typeof ACCENTS)[number];

/** Where the browser keeps the choice. The script in index.html reads the same key. */
export const ACCENT_KEY = "dipper.accent" satisfies KeptKey;

const accent = store<Accent>("coral");
let changed: (() => void) | undefined;

/** Shows the accent, and tells whoever draws with it. */
function show(next: Accent): void {
  if (next === "coral") {
    document.documentElement.removeAttribute("data-accent");
  } else {
    document.documentElement.setAttribute("data-accent", next);
  }
  const moved = next !== accent.get();
  accent.set(next);
  if (moved) {
    changed?.();
  }
}

/** Anything but a stored preset means coral, the default. */
const stored = storedChoice(ACCENT_KEY, ACCENTS, "coral");

/**
 * Sets this browser's accent, and keeps it for the next visit. In a browser that blocks storage,
 * the choice lasts until the page closes.
 */
export function setAccent(next: Accent): void {
  stored.write(next);
  show(next);
}

/**
 * Shows the stored choice, then follows a choice made in another tab. Calls `onChange` after each
 * change of accent, for what CSS can't redraw, such as the tab icon. Returns a function that
 * stops following.
 */
export function startAccent(onChange?: () => void): () => void {
  changed = onChange;
  const stopTabs = stored.follow(show);
  return () => {
    changed = undefined;
    stopTabs();
  };
}

/** The person's accent and a function that changes it, for Appearance. */
export function useAccent(): [Accent, (accent: Accent) => void] {
  return [accent.use(), setAccent];
}
