// Who may read a note and when Dipper reads it, which are two separate choices. Everyone in the
// audience can look the note up. Only the people alwaysFor names have it in every answer.
import { listed, matchesAudience, type DocumentAudience as Audience } from "@dipper/core/browser";
import type { Session } from "../../api.ts";
import type { NoteDelivery } from "../../knowledge-api.ts";
import type { ROLES } from "../../data/person.ts";

/** What the form holds. No audience is everyone, and an empty one is a choice not finished yet. */
export interface Delivery {
  readonly activation: "always" | "on_demand";
  readonly audience: Audience | undefined;
  readonly alwaysFor: Audience | undefined;
}

export const FOR_EVERYONE: Delivery = {
  activation: "on_demand",
  audience: undefined,
  alwaysFor: undefined,
};

export const deliveryOf = (note: {
  readonly activation?: "always" | "on_demand" | undefined;
  readonly audience?: Audience | undefined;
  readonly alwaysFor?: Audience | undefined;
}): Delivery => ({
  activation: note.activation ?? "on_demand",
  audience: note.audience,
  alwaysFor: note.alwaysFor,
});

type Names = "roles" | "groups" | "scopes";

/** The audience with a name in one of its lists added or taken out. An empty list goes away. */
export function withName(audience: Audience, list: Names, name: string, picked: boolean): Audience {
  const { [list]: held = [], ...others } = audience;
  const rest = held.filter((each) => each !== name);
  const next = picked ? [...rest, name] : rest;
  return next.length === 0 ? others : { ...others, [list]: next };
}

export function withFlag(
  audience: Audience,
  flag: "admins" | "warehouse",
  picked: boolean,
): Audience {
  const { [flag]: _held, ...others } = audience;
  return picked ? { ...others, [flag]: true as const } : others;
}

/** Whether a choice of some people names any. */
export const isPicked = (audience: Audience | undefined): boolean =>
  audience === undefined || Object.keys(audience).length > 0;

/** Whether the audience holds the person choosing it. Dipper refuses a note its writer can't read. */
export const includes = (
  { role, admin, groups }: Session,
  audience: Audience | undefined,
): boolean =>
  // A session has groups and scopes in one list.
  matchesAudience({ role: role ?? "viewer", admin, groups, scopes: groups }, audience);

/** Whether each choice of some people names at least one kind of them. */
export const isComplete = ({ activation, audience, alwaysFor }: Delivery): boolean =>
  isPicked(audience) && (activation !== "always" || isPicked(alwaysFor));

/** The same whatever order the parts were picked in. */
const keyOf = (audience: Audience | undefined): string =>
  audience === undefined
    ? ""
    : JSON.stringify([
        audience.admins,
        audience.roles?.toSorted(),
        audience.groups?.toSorted(),
        audience.scopes?.toSorted(),
        audience.warehouse,
      ]);

/**
 * Only what differs from the note as it was, since what a command isn't sent stays as it is. A new
 * note starts from FOR_EVERYONE. null takes a limit away.
 */
export function deliveryChanges(before: Delivery, next: Delivery): NoteDelivery {
  const alwaysFor = next.activation === "always" ? next.alwaysFor : undefined;
  return {
    ...(before.activation === next.activation ? {} : { activation: next.activation }),
    ...(keyOf(before.audience) === keyOf(next.audience) ? {} : { audience: next.audience ?? null }),
    ...(keyOf(before.alwaysFor) === keyOf(alwaysFor) ? {} : { alwaysFor: alwaysFor ?? null }),
  };
}

const ROLE_WORDS: Readonly<Record<(typeof ROLES)[number]["value"], string>> = {
  viewer: "viewers",
  editor: "editors",
  developer: "developers",
};

/** An audience in a sentence, such as "admins, editors and the finance group". */
export function audienceWords({
  admins,
  roles = [],
  groups = [],
  scopes = [],
  warehouse,
}: Audience): string {
  return listed([
    ...(admins === true ? ["admins"] : []),
    ...roles.map((role) => ROLE_WORDS[role]),
    ...groups.map((group) => `the ${group} group`),
    ...scopes.map((scope) => `anyone with the ${scope} scope`),
    ...(warehouse === true ? ["anyone who can query the warehouse"] : []),
  ]);
}

const ON_DEMAND = "Dipper looks this up when a question is about it.";

/** When Dipper reads a note that is in every answer, for whom, and what happens for the rest. */
const alwaysWords = (alwaysFor: Audience | undefined): string =>
  alwaysFor === undefined
    ? "Dipper reads this every time it answers someone who can read it."
    : `Dipper reads this every time it answers ${audienceWords(alwaysFor)}. For anyone else who can read it, Dipper looks it up when a question is about it.`;

export const deliveryWords = ({ activation, alwaysFor }: Delivery): string =>
  activation === "always" ? alwaysWords(alwaysFor) : ON_DEMAND;
