// Which of a chart's legend items a person has left out of it, and which they point at. Clicking
// an item leaves it out or puts it back, double-clicking shows it alone, and the chart fades the
// rest while one is pointed at. Choices are kept by series identity (`id`, defaulting to `key`), so
// they follow the series across in-place data changes and never leave a chart blank.
import { useMemo, useState } from "react";

export interface LegendKey {
  /** The series' data key in the current chart rows and marks. */
  readonly key: string;
  /** The series' identity across data changes. Defaults to `key`. */
  readonly id?: string | undefined;
}

export interface LegendToggle {
  /** The current items left out of the chart, by data key. */
  readonly hidden: ReadonlySet<string>;
  /** The item pointed at, by data key, when the chart draws it. */
  readonly pointed: string | undefined;
  /** Leaves an item out, or puts it back, by data key. */
  readonly toggle: (key: string) => void;
  /** Shows an item alone, or every item when it already is, by data key. */
  readonly isolate: (key: string) => void;
  readonly point: (key: string | undefined) => void;
}

type Hidden = ReadonlySet<string>;

const NONE: ReadonlySet<string> = new Set();

const idOf = (item: LegendKey): string => item.id ?? item.key;

const allShown = (hidden: Hidden, ids: readonly string[]): boolean =>
  ids.length < 2 || ids.every((id) => hidden.has(id));

/**
 * The hidden identities that apply to `ids`: none when the legend isn't shown (fewer than two
 * items) or when every current item was hidden, so a chart never draws nothing.
 */
export function activeHidden(hidden: Hidden, ids: readonly string[]): Hidden {
  if (hidden.size === 0 || allShown(hidden, ids)) {
    return NONE;
  }
  return new Set(ids.filter((id) => hidden.has(id)));
}

/** Clears `ids` from a copy of `hidden` when `activeHidden` is showing them all. */
function normalized(hidden: Hidden, ids: readonly string[]): Set<string> {
  const next = new Set(hidden);
  if (allShown(hidden, ids)) {
    for (const id of ids) {
      next.delete(id);
    }
  }
  return next;
}

/** The hidden items once this one is clicked. The last one shown stays: a chart draws something. */
export function toggled(hidden: Hidden, ids: readonly string[], id: string): Hidden {
  const next = normalized(hidden, ids);
  if (next.delete(id)) {
    return next;
  }
  const shown = ids.filter((other) => !next.has(other));
  return shown.length > 1 ? next.add(id) : next;
}

/**
 * The hidden items once this one is double-clicked: all the others, or none when it was already
 * alone. The double-click's own two clicks toggle the item first, and leave it as it was.
 */
export function isolated(hidden: Hidden, ids: readonly string[], id: string): Hidden {
  const next = normalized(hidden, ids);
  const alone = !next.has(id) && ids.every((other) => other === id || next.has(other));
  return new Set(alone ? [] : ids.filter((other) => other !== id));
}

/**
 * The data keys to fade: those of every legend item but the one pointed at, each with these
 * suffixes.
 */
export function fadedKeys(
  { pointed }: LegendToggle,
  items: readonly { readonly key: string }[],
  suffixes: readonly string[] = [""],
): ReadonlySet<string> {
  const keys = items.map(({ key }) => key);
  if (pointed === undefined || !keys.includes(pointed)) {
    return NONE;
  }
  const others = keys.filter((key) => key !== pointed);
  return new Set(others.flatMap((key) => suffixes.map((suffix) => `${key}${suffix}`)));
}

function hiddenKeys(items: readonly LegendKey[], active: Hidden): ReadonlySet<string> {
  if (active.size === 0) {
    return NONE;
  }
  return new Set(items.filter((item) => active.has(idOf(item))).map(({ key }) => key));
}

function pointedKey(
  items: readonly LegendKey[],
  hidden: Hidden,
  pointedId: string | undefined,
): string | undefined {
  if (pointedId === undefined) {
    return undefined;
  }
  const match = items.find((item) => idOf(item) === pointedId);
  return match !== undefined && !hidden.has(match.key) ? match.key : undefined;
}

export function useLegendToggle(items: readonly LegendKey[]): LegendToggle {
  const [hiddenIds, setHiddenIds] = useState<Hidden>(NONE);
  const [pointedId, setPointedId] = useState<string>();
  return useMemo(() => {
    const ids = items.map(idOf);
    const hidden = hiddenKeys(items, activeHidden(hiddenIds, ids));
    const keyToId = new Map(items.map((item) => [item.key, idOf(item)]));
    return {
      hidden,
      pointed: pointedKey(items, hidden, pointedId),
      toggle: (key) => {
        const id = keyToId.get(key);
        if (id !== undefined) {
          setHiddenIds((now) => toggled(now, ids, id));
        }
      },
      isolate: (key) => {
        const id = keyToId.get(key);
        if (id !== undefined) {
          setHiddenIds((now) => isolated(now, ids, id));
        }
      },
      point: (key) => {
        setPointedId(key === undefined ? undefined : keyToId.get(key));
      },
    };
  }, [items, hiddenIds, pointedId]);
}
