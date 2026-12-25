// Changes to the grid, shared with Home's drag preview. No reads or writes.
import {
  addTile,
  fitAddition,
  homeSizes,
  homeTileAt,
  moveTile,
  overlaps,
  placeTiles,
  sizeRange,
  tidyDesk,
} from "./grid.ts";
import {
  DESK_COLUMNS,
  DESK_ROWS,
  type HomeEdit,
  type HomeLayout,
  type HomePlacement,
  type HomeShortcut,
  type HomeTile,
} from "./layout.ts";
import { numbers, shortcuts } from "./references.ts";
import { HOME_METRICS } from "../model/metric-result.ts";
import { CommandError } from "../errors.ts";

function refuse(message: string): never {
  throw new CommandError("invalid_input", message);
}

function placed(items: HomeTile[] | undefined): HomeTile[] {
  return items ?? refuse("There’s no room for that here. Move or remove something first.");
}

function unique(items: HomeTile[]): void {
  const all = [...items, ...items.flatMap((item) => (item.kind === "folder" ? item.inside : []))];
  if (new Set(all.map(({ id }) => id)).size !== all.length) {
    refuse("Give each item on Home a different ID.");
  }
  const metrics = numbers(items);
  if (metrics.length > HOME_METRICS || new Set(metrics).size !== metrics.length) {
    refuse("Choose up to eight different numbers for Home.");
  }
  if (shortcuts(items).length > 1000) {
    refuse("Keep at most 1,000 shortcuts on Home.");
  }
}

export function nextId(items: readonly HomeTile[], prefix: string): string {
  const ids = new Set([...items, ...shortcuts(items)].map(({ id }) => id));
  let i = 1;
  while (ids.has(`${prefix}-${String(i)}`)) {
    i += 1;
  }
  return `${prefix}-${String(i)}`;
}

function iconOnly(icon: HomeShortcut): HomeShortcut {
  const { id, kind, target, name } = icon;
  return { id, kind, target, ...(name === undefined ? {} : { name }) };
}

function find(items: HomeTile[], id: string): HomeTile | HomeShortcut {
  return (
    items.find((item) => item.id === id) ??
    shortcuts(items).find((item) => item.id === id) ??
    refuse("That item isn’t on your Home. Read home.layout.get for its ID.")
  );
}

function remove(items: HomeTile[], id: string): HomeTile[] {
  find(items, id);
  return items
    .filter((item) => item.id !== id)
    .map((item) =>
      item.kind === "folder"
        ? { ...item, inside: item.inside.filter((each) => each.id !== id) }
        : item,
    );
}

function file(items: HomeTile[], id: string, into: string): HomeTile[] {
  const source = find(items, id);
  if (!("target" in source) || id === into) {
    return refuse("Move a shortcut onto a different shortcut or folder.");
  }
  const icon = iconOnly(source);
  const rest = remove(items, id);
  const holder = rest.find((each) => each.id === into);
  if (holder === undefined) {
    return refuse("Choose a folder or a shortcut on the desk.");
  }
  const join = (): HomeTile => {
    if (holder.kind === "folder") {
      return { ...holder, inside: [...holder.inside, icon] };
    }
    if (!("target" in holder)) {
      return refuse("Only a shortcut or folder can hold another shortcut.");
    }
    const { x, y, w, h } = holder;
    return {
      x,
      y,
      w,
      h,
      id: nextId(items, "folder"),
      kind: "folder",
      name: "New folder",
      inside: [iconOnly(holder), icon],
    };
  };
  return rest.map((item) => (item === holder ? join() : item));
}

function rename(items: HomeTile[], id: string, name: string | null): HomeTile[] {
  const target = find(items, id);
  if (!("target" in target) && target.kind !== "folder") {
    return refuse("Choose a shortcut or folder to rename.");
  }
  const named = <T extends HomeShortcut>(item: T): T => {
    if (item.id !== id) {
      return item;
    }
    const copy = { ...item };
    if (name === null) {
      delete copy.name;
    } else {
      copy.name = name.trim();
    }
    return copy;
  };
  return items.map((item) => {
    if (item.kind === "folder") {
      return {
        ...item,
        name: item.id === id ? (name?.trim() ?? "New folder") : item.name,
        inside: item.inside.map(named),
      };
    }
    return "target" in item ? named(item) : item;
  });
}

type Move = Extract<HomeEdit, { op: "move" | "add" }>;
function coordinates({ x, y, w, h }: Move) {
  return {
    ...(x === undefined ? {} : { x }),
    ...(y === undefined ? {} : { y }),
    ...(w === undefined ? {} : { w }),
    ...(h === undefined ? {} : { h }),
  };
}

function add(items: HomeTile[], change: Extract<Move, { op: "add" }>): HomeTile[] {
  const at = coordinates(change);
  const item = homeTileAt(change.item, at);
  const next = [...items, item];
  unique(next);
  if (change.into !== undefined) {
    if (Object.keys(at).length > 0) {
      refuse("Choose either a position on Home or a destination folder.");
    }
    return file(next, item.id, change.into);
  }
  if (change.x !== undefined || change.y !== undefined) {
    return placed(moveTile(items, item, at));
  }
  return placed(
    change.w === undefined && change.h === undefined
      ? fitAddition(items, item)
      : addTile(items, item),
  );
}
function position(items: HomeTile[], change: Move): HomeTile[] {
  const at = coordinates(change);
  const { x, y } = change;
  if (change.op === "add") {
    return add(items, change);
  }
  const item = find(items, change.id);
  if ("x" in item) {
    return placed(moveTile(items, item, at));
  }
  const rest = remove(items, item.id);
  const next = homeTileAt(item, at);
  return placed(
    x === undefined && y === undefined ? addTile(rest, next) : moveTile(rest, next, at),
  );
}

/** The item at the exact place asked for, or a refusal. A drag clamps instead (homeTileAt). */
function exactly(items: HomeTile[], { id, x, y, w, h }: HomePlacement): HomeTile {
  const item = find(items, id);
  if (!("x" in item)) {
    return refuse(`${id} is in a folder. Take it out with move first.`);
  }
  const tile = { ...item, x, y, w: w ?? item.w, h: h ?? item.h };
  const limits = homeSizes(item);
  const allowed = homeTileAt(item, tile);
  if (allowed.w !== tile.w || allowed.h !== tile.h) {
    refuse(`${id} can be ${sizeRange(limits)}, not ${String(tile.w)}×${String(tile.h)}.`);
  }
  if (allowed.x !== x || allowed.y !== y) {
    refuse(
      `${id} doesn’t fit there. Home has ${String(DESK_COLUMNS)} columns and ${String(DESK_ROWS)} rows, counted from 0.`,
    );
  }
  return tile;
}

function place(items: HomeTile[], places: readonly HomePlacement[]): HomeTile[] {
  const fixed: HomeTile[] = [];
  for (const each of places) {
    const tile = exactly(items, each);
    const hit = fixed.find((other) => other.id === tile.id || overlaps(other, tile));
    if (hit !== undefined) {
      refuse(
        hit.id === tile.id
          ? `Place ${tile.id} only once.`
          : `${hit.id} and ${tile.id} overlap. Give them places of their own.`,
      );
    }
    fixed.push(tile);
  }
  return placed(placeTiles(items, fixed));
}

function write(items: HomeTile[], id: string, text: string): HomeTile[] {
  if (find(items, id).kind !== "note") {
    refuse("Choose a sticky note on Home.");
  }
  return items.map((item) => (item.id === id && item.kind === "note" ? { ...item, text } : item));
}

function filtered(
  layout: HomeLayout,
  { id, inputs }: Extract<HomeEdit, { op: "filter" }>,
): HomeLayout {
  if (id === undefined) {
    return { ...layout, filters: inputs };
  }
  if (find(layout.items, id).kind !== "component") {
    refuse("Only app widgets have their own inputs.");
  }
  return {
    ...layout,
    items: layout.items.map((item) =>
      item.id === id && item.kind === "component" ? { ...item, inputs } : item,
    ),
  };
}

type Arrangement = Exclude<HomeEdit, { op: "reset" }>;
export function arrange(layout: HomeLayout, change: Arrangement): HomeLayout {
  const { items } = layout;
  if (change.op === "wallpaper") {
    return { ...layout, scene: change.scene, sky: change.sky };
  }
  if (change.op === "window") {
    const { box } = change;
    const rest = layout.windows.filter(
      (each) => each.kind !== box.kind || each.target !== box.target,
    );
    return { ...layout, windows: [...rest.slice(-99), box] };
  }
  if (change.op === "filter") {
    return filtered(layout, change);
  }
  return { ...layout, items: editItems(items, change) };
}
type ItemEdit = Exclude<Arrangement, { op: "wallpaper" | "window" | "filter" }>;
function editItems(items: HomeTile[], change: ItemEdit): HomeTile[] {
  switch (change.op) {
    case "write":
      return write(items, change.id, change.text);
    case "rename":
      return rename(items, change.id, change.name);
    case "remove":
      return remove(items, change.id);
    case "file":
      return file(items, change.id, change.into);
    case "tidy":
      return tidyDesk(items);
    case "place":
      return place(items, change.items);
    case "add":
    case "move":
      return position(items, change);
  }
}
