// The data a custom component's code is written against (concept/custom-components.md). A page
// opened before a publish holds the old datasets, so it says which when it asks for the code.
import { custom, type App, type CustomComponent } from "@dipper/contracts";

/** The card's datasets and inputs as the app defines them, as text to compare. */
export function cardReads(app: Pick<App, "datasets">, card: CustomComponent): string {
  const { dataset = null, also = [], sets = [] } = card;
  const definitions = custom.datasets(card).map((name) => app.datasets?.[name] ?? null);
  return JSON.stringify({ dataset, also, sets, definitions });
}
