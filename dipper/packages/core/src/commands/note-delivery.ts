// Who a note is for beyond its subjects, and whether Dipper brings it into every task
// (concept/business-context.md#notes). Only an admin decides either, so any change to a note that is
// always included is an admin's too, down to its words.
import { parseAccess, type Person } from "../access/access.ts";
import { checkDelivery, matchesAudience } from "../access/audience.ts";
import { readAccessFile } from "../access/file.ts";
import { routineIdOf } from "../access/person.ts";
import { CommandError, invalidInput } from "../errors.ts";
import type { NoteBody } from "../notes/store.ts";
import type { Audience, Delivery } from "../schema/document.ts";

/** What a change to a note asks for. Left out, a field stays. Null clears it. */
export interface AskedDelivery {
  readonly activation?: Delivery["activation"];
  readonly audience?: Audience | null | undefined;
  readonly alwaysFor?: Audience | null | undefined;
}

export const deliveryOf = ({ activation, audience, alwaysFor }: Delivery): Delivery => ({
  ...(activation === "always" && { activation }),
  ...(audience && { audience }),
  ...(alwaysFor && { alwaysFor }),
});

/** The asked policy over the one it changes. Turning always off drops whom it was for. */
export function deliveryFrom(asked: AskedDelivery, kept: Delivery): Delivery {
  const { activation = kept.activation, audience = kept.audience } = asked;
  const still = activation === "always" ? kept.alwaysFor : undefined;
  const { alwaysFor = still } = asked;
  return deliveryOf({
    ...(activation && { activation }),
    ...(audience && { audience }),
    ...(alwaysFor && { alwaysFor }),
  });
}

const within = (some: readonly string[] = [], all: readonly string[] = []): boolean =>
  some.every((each) => all.includes(each));

/** Whether everyone in the first audience is in the second, whoever they are. */
export function audienceWithin(inner: Audience | undefined, outer: Audience | undefined): boolean {
  if (outer === undefined) {
    return true;
  }
  return (
    inner !== undefined &&
    (inner.admins !== true || outer.admins === true) &&
    (inner.warehouse !== true || outer.warehouse === true) &&
    within(inner.roles, outer.roles) &&
    within(inner.groups, outer.groups) &&
    within(inner.scopes, outer.scopes)
  );
}

/** A correction says what its original said, so nobody the original is closed to may read it. */
export function inheriting(
  kept: Delivery,
  original: Pick<NoteBody, "audience"> | undefined,
): Delivery {
  return original?.audience && !audienceWithin(kept.audience, original.audience)
    ? { ...kept, audience: original.audience }
    : kept;
}

/** What a draft or publication must pass, on access.yaml as it is now. */
export interface DeliveryChange {
  readonly next: Delivery;
  /** The policy readers have now, or what a new note starts from. */
  readonly before: Delivery;
  /** The stable ID of whom the version is credited to. */
  readonly author: string;
  readonly original?: Pick<NoteBody, "audience"> | undefined;
}

export async function checkNoteDelivery(
  { repoDir, person }: { readonly repoDir: string; readonly person: Person },
  { next, before, author, original }: DeliveryChange,
): Promise<void> {
  if (!person.admin && [next, before].some(({ activation }) => activation === "always")) {
    throw adminsOnly();
  }
  const access = parseAccess(await readAccessFile(repoDir));
  checkDelivery(person, access, next, before);
  if (!audienceWithin(next.audience, original?.audience)) {
    throw invalidInput(
      "A correction can't reach anyone the original is closed to. Leave out audience to use the original's.",
    );
  }
  const routine = access.routines.find(({ email }) => routineIdOf(email) === author);
  if (!matchesAudience(routine ?? person, next.audience)) {
    throw invalidInput(
      "The audience leaves out the note's own author, who couldn't open it again. Add one of their groups or roles.",
    );
  }
}

export const adminsOnly = (): CommandError =>
  new CommandError(
    "forbidden",
    "Dipper always includes this note, so only an admin can change, replace or withdraw it.",
  );
