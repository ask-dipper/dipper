// What Dipper keeps in the stack's database, for the commands that read and change it.
import { CommandError, required } from "./errors.ts";
import { said } from "./failure-words.ts";

/**
 * The store, or the refusal where this Dipper has no database to keep it in. `what` starts the
 * sentence: "Pins are", "AI model use is".
 */
export function kept<Store>(store: Store | undefined, what: string): Store {
  return required(store, said("noDatabase", { what }));
}

/**
 * The refusal of a command whose work the web server does. In the web server itself (`served`)
 * the setting it lacks is the reason, and `missing` says so. Anywhere else, such as the CLI in its
 * own process, the server is what's missing, whatever the settings are.
 */
export function needsWebServer(
  { served }: { readonly served?: boolean | undefined },
  what: string,
  missing: string,
): CommandError {
  return new CommandError(
    "not_set_up",
    served === true
      ? missing
      : `${what} needs Dipper's running web server. Start it, or run dipper login to use a hosted one.`,
  );
}
