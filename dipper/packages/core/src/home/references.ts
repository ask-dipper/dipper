import { HUB_PIN, type PinnedApp } from "./pins.ts";
import type { HomeLayout, HomeShortcut, HomeTile } from "./layout.ts";

export function shortcuts(items: readonly HomeTile[]): HomeShortcut[] {
  return items.flatMap((item): HomeShortcut[] => {
    if ("target" in item) {
      return [item];
    }
    return item.kind === "folder" ? item.inside : [];
  });
}

export function numbers(items: readonly HomeTile[]): string[] {
  return items.flatMap((item) => (item.kind === "number" ? [item.metric] : []));
}

/** The metrics its icons open, in folders too. */
export function iconMetrics(items: readonly HomeTile[]): string[] {
  return shortcuts(items)
    .filter((item) => item.kind === "metric")
    .map((item) => item.target);
}

export function metricRefs(items: readonly HomeTile[]): string[] {
  return [...numbers(items), ...iconMetrics(items)];
}

function rewriteIcon<T extends HomeShortcut>(icon: T, changes: ReadonlyMap<string, string>): T {
  const target = icon.kind === "metric" ? changes.get(icon.target) : undefined;
  return target === undefined ? icon : { ...icon, target };
}

/** Only actual metric references change. Never rewrite a note, URL or display name. */
export function renameMetrics(
  layout: HomeLayout,
  changes: ReadonlyMap<string, string>,
): HomeLayout {
  const items = layout.items.map((item) => {
    if (item.kind === "number") {
      return { ...item, metric: changes.get(item.metric) ?? item.metric };
    }
    if (item.kind === "folder") {
      return { ...item, inside: item.inside.map((each) => rewriteIcon(each, changes)) };
    }
    return "target" in item ? rewriteIcon(item, changes) : item;
  });
  return { ...layout, items };
}

export function pinId(icon: HomeShortcut): string | undefined {
  if (icon.kind === "hub") {
    return HUB_PIN + icon.target;
  }
  return icon.kind === "app" ? icon.target : undefined;
}

/** One timestamp for all copies, retained until the last copy leaves. */
export function pinTimes(
  items: readonly HomeTile[],
  before: readonly PinnedApp[],
  at: string,
): PinnedApp[] {
  const ids = new Set(shortcuts(items).flatMap((item) => pinId(item) ?? []));
  const kept = before.filter(({ id }) => ids.delete(id));
  return [...kept, ...Array.from(ids, (id) => ({ id, pinnedAt: at }))];
}
