// Shared by commands and drag previews. A gap stays a gap until someone tidies the desk.
import { DESK_COLUMNS, DESK_ROWS, type HomeAddition, type HomeTile } from "./layout.ts";

type Size = readonly [width: number, height: number];
interface Dimensions {
  readonly size: Size;
  readonly min: Size;
  readonly max: Size;
}
const SMALL: Dimensions = { size: [1, 1], min: [1, 1], max: [1, 1] };
const SIZES: Record<Exclude<HomeAddition, { target: string }>["kind"], Dimensions> = {
  folder: SMALL,
  number: { size: [2, 2], min: [2, 1], max: [4, 3] },
  component: { size: [4, 3], min: [2, 2], max: [10, 6] },
  note: { size: [2, 2], min: [2, 1], max: [4, 4] },
  bird: { size: [2, 2], min: [2, 2], max: [4, 3] },
  chats: { size: [4, 2], min: [3, 2], max: [6, 5] },
  tips: { size: [4, 3], min: [3, 1], max: [6, 6] },
  recents: { size: [4, 1], min: [2, 1], max: [8, 2] },
  ask: { size: [4, 1], min: [3, 1], max: [8, 2] },
  fresh: { size: [3, 1], min: [2, 1], max: [4, 1] },
};

export const homeSizes = (item: HomeAddition): Dimensions =>
  "target" in item ? SMALL : SIZES[item.kind];

/** The sizes each kind can have, from the same limits, in words for the command's help. */
export function sizeGuide(): string {
  const each = Object.entries(SIZES)
    .filter(([kind]) => kind !== "folder")
    .map(([kind, dimensions]) => `${kind} ${sizeRange(dimensions)}`);
  return `Sizes in columns×rows: ${each.join(", ")}. Shortcuts and folders are always 1×1.`;
}

export const sizeRange = ({ min, max }: Dimensions): string =>
  `${min.join("×")} to ${max.join("×")}`;

interface Spot {
  readonly x: number;
  readonly y: number;
}
type Rect = Spot & { readonly w: number; readonly h: number };
type Change = Partial<Rect>;
const clamp = (v: number, min: number, max: number) => Math.max(min, Math.min(max, v));

export function homeTileAt(item: HomeAddition, at: Change = {}): HomeTile {
  const { min, max, size } = homeSizes(item);
  const w = clamp(at.w ?? size[0], min[0], max[0]);
  const h = clamp(at.h ?? size[1], min[1], max[1]);
  return {
    ...item,
    w,
    h,
    x: clamp(at.x ?? 0, 0, DESK_COLUMNS - w),
    y: clamp(at.y ?? 0, 0, DESK_ROWS - h),
  };
}

export const overlaps = (a: Rect, b: Rect): boolean =>
  a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
const inOrder = (a: Spot, b: Spot) => a.y - b.y || a.x - b.x;
const area = (item: Rect) => item.w * item.h;
const small = (item: HomeTile) => "target" in item || item.kind === "folder";

/** With a distance, choose the nearest free spot. Otherwise use reading order. */
function free(
  item: HomeTile,
  placed: readonly HomeTile[],
  cols: number,
  rows: number,
  nearest = false,
): HomeTile | undefined {
  let best: HomeTile | undefined;
  let distance = Infinity;
  for (let y = 0; y <= rows - item.h; y += 1) {
    for (let x = 0; x <= cols - item.w; x += 1) {
      const tried = { ...item, x, y };
      const away = Math.hypot(x - item.x, y - item.y);
      if (away >= distance || placed.some((other) => overlaps(tried, other))) {
        continue;
      }
      if (!nearest) {
        return tried;
      }
      distance = away;
      best = tried;
    }
  }
  return best;
}

export function addTile(items: readonly HomeTile[], item: HomeTile): HomeTile[] | undefined {
  const spot = free(item, items, DESK_COLUMNS, DESK_ROWS);
  return spot === undefined ? undefined : [...items, spot];
}

/** A new widget without an explicit size takes the largest free rectangle up to its usual size.
 * Keep existing items in place and prefer width when two choices occupy the same area. */
export function fitAddition(items: HomeTile[], tile: HomeTile): HomeTile[] | undefined {
  const { min } = homeSizes(tile);
  const sizes: HomeTile[] = [];
  for (let w = tile.w; w >= min[0]; w -= 1) {
    for (let h = tile.h; h >= min[1]; h -= 1) {
      sizes.push({ ...tile, w, h });
    }
  }
  for (const option of sizes.toSorted((a, b) => area(b) - area(a))) {
    const placed = addTile(items, option);
    if (placed) {
      return placed;
    }
  }
  return undefined;
}

function settle(others: HomeTile[], dropped: HomeTile, resized: boolean): HomeTile[] | undefined {
  const hits = others.filter((other) => overlaps(other, dropped));
  // A small tile steps around a larger one. Resizing pushes its neighbours out of the way.
  if (!resized && hits.some((other) => area(other) > area(dropped))) {
    const aside = free(dropped, others, DESK_COLUMNS, DESK_ROWS, true);
    return aside === undefined ? undefined : [...others, aside];
  }
  return makeRoom([dropped], others);
}

/** Keeps the fixed tiles where they are. Each other tile they cover takes the nearest free spot. */
function makeRoom(fixed: readonly HomeTile[], others: readonly HomeTile[]): HomeTile[] | undefined {
  const hits = others.filter((other) => fixed.some((tile) => overlaps(other, tile)));
  const placed = [...fixed, ...others.filter((other) => !hits.includes(other))];
  for (const pushed of hits.toSorted((a, b) => area(b) - area(a))) {
    const spot = free(pushed, placed, DESK_COLUMNS, DESK_ROWS, true);
    if (spot === undefined) {
      return undefined;
    }
    placed.push(spot);
  }
  return placed;
}

const inOrderOf = (items: readonly HomeTile[], placed: readonly HomeTile[]): HomeTile[] => {
  const byId = new Map(placed.map((each) => [each.id, each]));
  return items.map((each) => byId.get(each.id) ?? each);
};

/** Puts tiles that are already on the desk exactly where they say, together. */
export function placeTiles(
  items: readonly HomeTile[],
  fixed: readonly HomeTile[],
): HomeTile[] | undefined {
  const ids = new Set(fixed.map(({ id }) => id));
  const placed = makeRoom(
    fixed,
    items.filter(({ id }) => !ids.has(id)),
  );
  return placed === undefined ? undefined : inOrderOf(items, placed);
}

/** Keep the original order so moving a tile doesn't reorder the metric picker or remount widgets. */
export function moveTile(
  items: readonly HomeTile[],
  item: HomeTile,
  by: Change,
): HomeTile[] | undefined {
  const dropped = homeTileAt(item, { x: item.x, y: item.y, w: item.w, h: item.h, ...by });
  const others = items.filter(({ id }) => id !== item.id);
  const placed = settle(others, dropped, item.w !== dropped.w || item.h !== dropped.h);
  if (placed === undefined) {
    return undefined;
  }
  return inOrderOf(others.length === items.length ? [...items, item] : items, placed);
}

export function tidyDesk(items: HomeTile[]): HomeTile[] {
  const placed: HomeTile[] = items
    .filter(small)
    .toSorted(inOrder)
    .map((item, index) => ({
      ...item,
      x: Math.floor(index / DESK_ROWS),
      y: index % DESK_ROWS,
    }));
  for (const item of items.filter((each) => !small(each)).toSorted(inOrder)) {
    const spot = free(item, placed, DESK_COLUMNS, DESK_ROWS);
    if (spot === undefined) {
      return items;
    }
    placed.push(spot);
  }
  return items.map((item) => placed.find(({ id }) => id === item.id) ?? item);
}

/** A narrow window has its own read-only arrangement. Never write these coordinates back. */
export function foldDesk(
  items: readonly HomeTile[],
  cols: number,
): { items: HomeTile[]; rows: number } {
  const icons = items
    .filter(small)
    .toSorted((a, b) => a.x - b.x || a.y - b.y)
    .map((item, index) => ({ ...item, x: index % cols, y: Math.floor(index / cols) }));
  const top = Math.ceil(icons.length / cols);
  const placed: HomeTile[] = [];
  const widgets = items
    .filter((each) => !small(each))
    .toSorted((a, b) => Number(b.kind === "bird") - Number(a.kind === "bird") || inOrder(a, b));
  let height = 0;
  for (const item of widgets) {
    // Two widgets cannot share a three-column row. Use its full width and keep the bird
    // close to the shortcuts, leaving room for a number above the fold.
    const next =
      cols === 3
        ? { ...item, w: cols, h: item.kind === "bird" ? 1 : item.h }
        : { ...item, w: Math.min(item.w, cols) };
    const spot = free(next, placed, cols, height + next.h) ?? { ...next, x: 0, y: height };
    height = Math.max(height, spot.y + spot.h);
    placed.push(spot);
  }
  return {
    items: [...icons, ...placed.map((item) => ({ ...item, y: item.y + top }))],
    rows: Math.max(1, top + height),
  };
}
