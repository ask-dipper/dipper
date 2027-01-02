// What Dipper's database holds for a slide deck beside its app.yaml: its comments, its pictures and
// the rows its numbers were frozen with (concept/slides.md). They belong to the deck, whoever
// saved them, and go when it does.
import type { Context } from "../command.ts";
import { CommandError } from "../errors.ts";
import type { CustomAppStateStore } from "./custom/state-store.ts";

/** No person has the name `deck`, so a deck's things never mix with someone's preferences. */
const DECK = "deck";

const keyOf = (appId: string, key: string, person = DECK) =>
  ({ appId, scope: "live", person, key: `slides:${key}` }) as const;

function storeOf({ customState }: Pick<Context, "customState">): CustomAppStateStore {
  if (customState === undefined) {
    throw new CommandError(
      "not_set_up",
      "A slide deck's comments, pictures and frozen numbers need Dipper's database, which isn't set up here.",
    );
  }
  return customState;
}

/** What the deck keeps under the key, or null: for everyone, or for the one person named. */
export async function readDeckValue(
  context: Pick<Context, "customState">,
  appId: string,
  key: string,
  person?: string,
): Promise<unknown> {
  return storeOf(context).getPreference(keyOf(appId, key, person));
}

export async function keepDeckValue(
  context: Pick<Context, "customState" | "now">,
  appId: string,
  key: string,
  value: unknown,
  person?: string,
): Promise<void> {
  await storeOf(context).setPreference(
    keyOf(appId, key, person),
    value,
    context.now().toISOString(),
  );
}
