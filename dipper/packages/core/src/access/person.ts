// The identity shared by a person's private records across command surfaces.
import type { Person } from "./access.ts";

/** An email as Dipper compares them, and as the ledger keeps a person. */
export function personKey(email: string): string {
  return email.trim().toLowerCase();
}

/** The caller as a store names them: in lowercase, so a change of case in access.yaml loses nothing. */
export function personOf(context: { readonly person: Pick<Person, "email"> }): string {
  return personKey(context.person.email);
}
