// The identity shared by a person's private records across command surfaces, and that of a routine the
// workspace owns, which stands where an email does (concept/routines.md#a-routine-the-workspace-owns).

/** An email as Dipper compares them, and as the ledger keeps a person. */
export function personKey(email: string): string {
  return email.trim().toLowerCase();
}

const ROUTINE = "routine:";

/** Names a routine the workspace owns wherever a person's email would go. It holds no @, so nobody can sign in as one. */
export const routineKey = (id: string): string => `${ROUTINE}${id}`;

/** The ID in a routine's key. */
export const routineIdOf = (key: string): string => key.slice(ROUTINE.length);

/** Whether the key names a routine the workspace owns, and no person. */
export const isRoutineKey = (key: string): boolean => key.startsWith(ROUTINE);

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
