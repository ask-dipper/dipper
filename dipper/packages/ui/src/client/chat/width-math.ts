// The chat panel's width as numbers (concept/chat.md): 460 pixels by default or 520 above a sheet,
// between 320 and 960, and never more than 60% of the window. At 680 pixels or wider the panel
// shows a conversation sidebar beside the thread. Each browser remembers the width a person set. A
// window too narrow to leave the page 320 pixels beside the panel has no popup: the chat is a full
// page there.
import type { KeptKey } from "../browser/stored.ts";

/** The width of a panel nobody has resized. */
export const START_WIDTH = 460;
/** The narrowest the panel gets, even in a window where that is over 60%. */
export const MIN_WIDTH = 320;
const MAX_WIDTH = 960;
/** The narrowest panel (or expanded viewport) that has room for the conversation sidebar. */
export const SIDEBAR_MIN_WIDTH = 680;
/** The most of the window the panel takes. */
const SHARE = 0.6;

/** The least of the page that stays in view beside the popup. */
const PAGE_MIN = 320;

/** Whether a window `viewport` pixels wide has room for the panel beside the page. */
export function docks(viewport: number): boolean {
  return viewport >= MIN_WIDTH + PAGE_MIN;
}

/** Where the browser keeps the width. */
export const WIDTH_KEY = "dipper.chat-width" satisfies KeptKey;
/** Where the browser remembers whether the person collapsed the conversation sidebar. */
export const SIDEBAR_KEY = "dipper.chat-sidebar" satisfies KeptKey;

/** The widest the panel gets in a window `viewport` pixels wide. */
export function maxWidth(viewport: number): number {
  return Math.max(MIN_WIDTH, Math.min(MAX_WIDTH, Math.floor(SHARE * viewport)));
}

/** The whole-pixel width nearest `px` that the panel may have in a window `viewport` wide. */
export function clampWidth(px: number, viewport: number): number {
  return Math.max(MIN_WIDTH, Math.min(maxWidth(viewport), Math.round(px)));
}

/**
 * A stored width, as the number or the text a browser keeps. Anything but a width between 320 and
 * 960 leaves the surface to pick its own default.
 */
export function parseWidth(value: unknown): number | undefined {
  const width = typeof value === "string" ? Number.parseFloat(value) : value;
  return typeof width === "number" && width >= MIN_WIDTH && width <= MAX_WIDTH ? width : undefined;
}
