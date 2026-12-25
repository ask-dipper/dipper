import { HUB_PIN, type PinnedApp } from "./pins.ts";
import { homeTileAt } from "./grid.ts";
import { DESK_ROWS, type HomeLayout, type HomeShortcut, type HomeTile } from "./layout.ts";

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

/** Where the rest goes: under the numbers, or in their place until there are any. */
function roomUnder(numbers: number) {
  if (numbers === 0) {
    return { tips: { x: 4, y: 0, w: 6, h: 4 }, ask: { x: 4, y: 4 }, chats: { x: 8, y: 4 } };
  }
  const y = numbers > 4 ? 3 : 2;
  const left = DESK_ROWS - y;
  return {
    tips: { x: 8, y, h: left },
    ask: { x: 4, y },
    chats: { x: 4, y: y + 1, h: left - 1 },
  };
}

export function initialLayout(pins: PinnedApp[], metrics: readonly string[]): HomeLayout {
  const tiles = metrics.map((metric, index) =>
    homeTileAt(
      { id: `number-${String(index + 1)}`, kind: "number", metric },
      { x: 4 + (index % 4) * 2, y: index < 4 ? 0 : 2, w: 2, h: index < 4 ? 2 : 1 },
    ),
  );
  const room = roomUnder(tiles.length);
  const items = [
    ...firstPins(pins),
    ...tiles,
    homeTileAt({ kind: "bird", id: "bird" }, { x: 2, y: 4 }),
    homeTileAt({ kind: "chats", id: "chats" }, room.chats),
    homeTileAt({ kind: "tips", id: "tips" }, room.tips),
    homeTileAt({ kind: "ask", id: "ask" }, room.ask),
  ];
  return { items, windows: [], scene: "hills", sky: "now", filters: {} };
}
