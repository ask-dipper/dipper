// What Dipper keeps in the stack's database, for the commands that read and change it.
import { CommandError } from "./errors.ts";

/**
 * The store, or the refusal where this Dipper has no database to keep it in. `what` starts the
 * sentence: "Pins are", "AI model use is".
 */
export function kept<Store>(store: Store | undefined, what: string): Store {
  if (store === undefined) {
    throw new CommandError(
      "not_set_up",
      `${what} kept in the stack's database, and this Dipper has none set.`,
    );
  }
  return store;
}
