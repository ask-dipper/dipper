// Brings a PowerPoint file's slides into a deck's draft (concept/slides.md#powerpoint): its slides in
// place of the deck's, its charts' and tables' numbers as datasets, and its pictures in Dipper's
// database, all in one change.
import type { AppOp, ImportedPptxDeck, Slide, SlideElement } from "@dipper/contracts";
import type { Context } from "../command.ts";
import { CommandError } from "../errors.ts";
import { entriesOf, openAppDraft, withEntries } from "../apps/drafts/draft.ts";
import { replay } from "../apps/drafts/replay.ts";
import type { DraftView } from "../apps/drafts/schema.ts";
import { checkApp } from "../apps/check.ts";
import { addSlideImage } from "../apps/slides-images.ts";
import { editAndPreview } from "./app-cube-drafts.ts";

/** The name, or with a number after it when it is taken. */
function freeName(name: string, taken: Set<string>): string {
  let free = name;
  for (let count = 2; taken.has(free); count += 1) {
    free = `${name}_${String(count)}`;
  }
  taken.add(free);
  return free;
}

/** The names the deck gives what the file holds, by the names it came with. */
interface Renamed {
  readonly datasets: ReadonlyMap<string, string>;
  readonly images: ReadonlyMap<string, string>;
}

function renamed(element: SlideElement, { datasets, images }: Renamed): SlideElement {
  if (element.kind === "component") {
    const { dataset } = element.component;
    return {
      ...element,
      component: { ...element.component, dataset: datasets.get(dataset) ?? dataset },
    };
  }
  return element.kind === "image" && element.asset !== undefined
    ? { ...element, asset: images.get(element.asset) ?? element.asset }
    : element;
}

/** Saves the file's slides over the deck's, as the person's change to its draft. */
export async function importDeck(
  context: Context,
  id: string,
  { deck, datasets, images }: ImportedPptxDeck,
): Promise<DraftView> {
  const { app: now } = await openAppDraft(context, id, { change: true });
  if (now.slides === undefined) {
    throw new CommandError("invalid_input", `App ${id} is not a slide deck.`);
  }
  const added = new Map<string, string>();
  for (const [name, image] of Object.entries(images)) {
    added.set(name, (await addSlideImage(context, id, image)).id);
  }
  return editAndPreview(context, id, (draft, { code }) => {
    const text: unknown = replay(draft.base.text, draft.entries, context.weekStart).toJS();
    const checked = checkApp(text, context.weekStart);
    if (!checked.ok) {
      throw new CommandError("invalid_input", checked.problems.join(" "));
    }
    const { datasets: held = {}, slides: before } = checked.app;
    const taken = new Set(Object.keys(held));
    const names = new Map(Object.keys(datasets).map((name) => [name, freeName(name, taken)]));
    const ids = new Set(before?.slides.map((slide) => slide.id));
    const slides = deck.slides.map((slide): Slide => ({
      ...slide,
      id: freeName(slide.id, ids),
      elements: slide.elements.map((each) => renamed(each, { datasets: names, images: added })),
    }));
    const add = slides.map((slide) => ({ op: "slide.add" as const, slide }));
    const remove = (before?.slides ?? []).map((slide) => ({
      op: "slide.remove" as const,
      id: slide.id,
    }));
    const ops: AppOp[] = [
      ...(before?.frozen === undefined ? [] : [{ op: "slide.unfreeze" as const }]),
      ...(deck.theme === undefined ? [] : [{ op: "slide.theme.set" as const, theme: deck.theme }]),
      ...Object.entries(datasets).map(([name, dataset]) => ({
        op: "dataset.add" as const,
        name: names.get(name) ?? name,
        dataset,
      })),
      // A deck always holds 1 to 100 slides, so one old slide stays until the first new one is in.
      ...remove.slice(1),
      ...add.slice(0, 1),
      ...remove.slice(0, 1),
      ...add.slice(1),
    ];
    return withEntries(context, draft, entriesOf(context, ops), code);
  });
}
