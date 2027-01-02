// Undo on a deck that saves live (concept/slides.md#saving). It puts back only what the person's
// change did, and only where the deck still holds it, so it never takes out someone else's work.
import type { Slide, Slides } from "@dipper/core/browser";
import { sameJson } from "./deck-diff.ts";

interface Item {
  readonly id: string;
}

const idsOf = (items: readonly Item[]): string[] => items.map(({ id }) => id);

/** The object with each field the change set put back, where it still holds what the change left. */
function undoFields<T extends object>(now: T, before: T, after: T): T {
  const fields = new Map<string, unknown>(Object.entries(now));
  const back = new Map<string, unknown>();
  const was = new Map<string, unknown>(Object.entries(before));
  const left = new Map<string, unknown>(Object.entries(after));
  for (const key of new Set([...was.keys(), ...left.keys()])) {
    const changed = !sameJson(was.get(key), left.get(key));
    if (changed && sameJson(fields.get(key), left.get(key))) {
      // Undefined for a field the change added, which saving takes out.
      back.set(key, was.get(key));
    }
  }
  return { ...now, ...Object.fromEntries(back) };
}

/** The items in the order given, each one it doesn't name after the item it follows now. */
function ordered<T extends Item>(items: readonly T[], order: readonly string[]): T[] {
  const byId = new Map(items.map((item) => [item.id, item]));
  const result = order.flatMap((id) => byId.get(id) ?? []);
  items.forEach((item, index) => {
    if (!order.includes(item.id)) {
      const previous = items[index - 1]?.id;
      result.splice(result.findIndex(({ id }) => id === previous) + 1, 0, item);
    }
  });
  return result;
}

/** The list with the change's additions, removals, edits and moves taken back. */
function undoList<T extends Item>(
  lists: {
    readonly now: readonly T[];
    readonly before: readonly T[];
    readonly after: readonly T[];
  },
  undoItem: (now: T, before: T, after: T) => T,
): T[] {
  const { now, before, after } = lists;
  const was = new Map(before.map((item) => [item.id, item]));
  const left = new Map(after.map((item) => [item.id, item]));
  const kept = now.flatMap((item) => {
    const [old, mine] = [was.get(item.id), left.get(item.id)];
    if (mine === undefined) {
      return [item];
    }
    if (old === undefined) {
      return sameJson(item, mine) ? [] : [item];
    }
    return [undoItem(item, old, mine)];
  });
  const here = new Set(idsOf(now));
  const back = before.filter(({ id }) => !left.has(id) && !here.has(id));
  const shared = (ids: readonly string[], other: ReadonlySet<string>) =>
    ids.filter((id) => other.has(id));
  const stillMine = sameJson(shared(idsOf(now), new Set(left.keys())), shared(idsOf(after), here));
  // Someone else moved things since, so their order stays and what comes back goes at the end.
  return stillMine ? ordered([...kept, ...back], idsOf(before)) : [...kept, ...back];
}

const undoSlide = (now: Slide, before: Slide, after: Slide): Slide => {
  const { elements, ...fields } = now;
  const { elements: was, ...oldFields } = before;
  const { elements: left, ...newFields } = after;
  return {
    ...undoFields(fields, oldFields, newFields),
    elements: undoList({ now: elements, before: was, after: left }, undoFields),
  };
};

/** The deck as it is now, without the change that turned `before` into `after`. */
export function undoIn(now: Slides, before: Slides, after: Slides): Slides {
  const slides = undoList(
    { now: now.slides, before: before.slides, after: after.slides },
    undoSlide,
  );
  const lookOf = ({ theme, themeId }: Slides): object => ({ theme, themeId });
  const { themeId: _id, ...rest } = now;
  const themed =
    !sameJson(lookOf(before), lookOf(after)) && sameJson(lookOf(now), lookOf(after))
      ? {
          ...rest,
          theme: before.theme ?? {},
          ...(before.themeId === undefined ? {} : { themeId: before.themeId }),
        }
      : now;
  // A deck always keeps a slide.
  return { ...themed, slides: slides.length === 0 ? now.slides : slides };
}
