import { HUB_PIN, type PinnedApp } from "./pins.ts";
import { homeTileAt } from "./grid.ts";
import type { HomeLayout, HomeShortcut, HomeTile } from "./layout.ts";

export function pinIcon(id: string, key: string): HomeShortcut {
  return id.startsWith(HUB_PIN)
    ? { id: key, kind: "hub", target: id.slice(HUB_PIN.length) }
    : { id: key, kind: "app", target: id };
}

function firstPins(pins: PinnedApp[]): HomeTile[] {
  const icons = pins.map(({ id }, index) => pinIcon(id, `pin-${String(index + 1)}`));
  const placed: HomeTile[] = icons
    .slice(0, 10)
    .map((icon, index) => homeTileAt(icon, { x: Math.floor(index / 5), y: index % 5 }));
  if (icons.length > 10) {
    placed.push(
      homeTileAt(
        { id: "more-pins", kind: "folder", name: "More apps", inside: icons.slice(10) },
        { x: 2, y: 0 },
      ),
    );
  }
  return placed;
}

export function initialLayout(pins: PinnedApp[], metrics: readonly string[]): HomeLayout {
  const tiles = metrics.map((metric, index) =>
    homeTileAt(
      { id: `number-${String(index + 1)}`, kind: "number", metric },
      { x: 4 + (index % 4) * 2, y: index < 4 ? 0 : 2, w: 2, h: index < 4 ? 2 : 1 },
    ),
  );
  const items = [
    ...firstPins(pins),
    ...tiles,
    homeTileAt({ kind: "bird", id: "bird" }, { x: 2, y: 4 }),
    homeTileAt({ kind: "chats", id: "chats" }, { x: 8, y: 3 }),
    homeTileAt({ kind: "tips", id: "tips" }, { x: 8, y: 5 }),
    homeTileAt({ kind: "ask", id: "ask" }, { x: 4, y: 3 }),
  ];
  return { items, windows: [], scene: "hills", sky: "now", filters: {} };
}
