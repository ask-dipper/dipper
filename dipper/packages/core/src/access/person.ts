// The identity shared by a person's private records across command surfaces.

/** An email as Dipper compares them, and as the ledger keeps a person. */
export function personKey(email: string): string {
  return email.trim().toLowerCase();
}

/**
 * Whether the stored owner is a routine the workspace once owned and no person. Its old chats and
 * model use stay under that key.
 */
export const isRoutineKey = (owner: string): boolean => owner.startsWith("routine:");

/**
 * What a store calls someone in place of their email once the address is taken from them, so what
 * is kept of theirs stays, and says whose it was, but is nobody's who gets the address next. The
 * space keeps it from ever being an email.
 */
export function formerKey(email: string, at: Date): string {
  return `${personKey(email)} (former, ${at.toISOString().slice(0, -1).replace("T", " ")})`;
}

/** The caller as a store names them: in lowercase, so a change of case in access.yaml loses nothing. */
export function personOf(context: { readonly person: { readonly email: string } }): string {
  return personKey(context.person.email);
}
