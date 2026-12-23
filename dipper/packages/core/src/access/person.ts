// The identity shared by a person's private records across command surfaces.
import type { Context } from "../command.ts";
import { personKey } from "../usage/ledger.ts";

/** The caller as a store names them: in lowercase, so a change of case in access.yaml loses nothing. */
export function personOf(context: Pick<Context, "person">): string {
  return personKey(context.person.email);
}
