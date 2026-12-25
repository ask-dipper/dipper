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

/** Only the number tiles change. Never rewrite a note, URL or display name. */
export function renameMetrics(
  layout: HomeLayout,
  changes: ReadonlyMap<string, string>,
): HomeLayout {
  const items = layout.items.map((item) =>
    item.kind === "number" ? { ...item, metric: changes.get(item.metric) ?? item.metric } : item,
  );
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
