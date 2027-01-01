// Freezing a slide deck's numbers (concept/slides.md#live-and-frozen-numbers): reading every dataset
// of its draft, as the person freezing it, and keeping the rows.
import type { App, FreezeSlides, SlideFrozen } from "@dipper/contracts";
import type { Context } from "../command.ts";
import { CommandError } from "../errors.ts";
import { appToRead, openAppDraft } from "../apps/drafts/draft.ts";
import { inputValues } from "../apps/inputs.ts";
import { runDataset, runSparkline } from "../apps/run.ts";
import { freezeDeck, thawed } from "../apps/slides-frozen.ts";
import { contextToRead } from "./app-cube-drafts.ts";

/** Keeps the rows the draft's datasets return now, and says what the deck's file holds of them. */
export async function freezeDraft(
  live: Context,
  id: string,
  { label, inputs = {} }: FreezeSlides,
): Promise<SlideFrozen> {
  const opened = await openAppDraft(live, id, { change: true });
  // The draft's own datasets where there is one: the published deck may lack them, or not exist.
  const app: App = thawed(
    opened.stored.draft === undefined ? opened.app : await appToRead(live, id, true),
  );
  if (app.slides === undefined) {
    throw new CommandError("invalid_input", `App ${id} is not a slide deck.`);
  }
  inputValues(app, inputs, live.weekStart);
  const context = await contextToRead(live, app, { draft: true });
  const request = (dataset: string) => ({ app, dataset, inputs, draft: true });
  return freezeDeck(context, app, label, {
    run: async (dataset) => runDataset(context, request(dataset)),
    line: async (dataset) => runSparkline(context, request(dataset)),
  });
}
