// Who may read a note, term or event and when Dipper includes it, in words for the card that publishes it
// (concept/business-context.md). A setting this doesn't know fails the check, so nobody is asked
// to allow one the card can't show.
import { listed } from "@dipper/core";
import Type, { type Static } from "typebox";

const strict = { additionalProperties: false };
const Names = Type.Array(Type.String());
const Audience = Type.Object(
  {
    admins: Type.Optional(Type.Literal(true)),
    roles: Type.Optional(Names),
    groups: Type.Optional(Names),
    scopes: Type.Optional(Names),
    warehouse: Type.Optional(Type.Literal(true)),
  },
  strict,
);
type Audience = Static<typeof Audience>;

export const Delivery = {
  activation: Type.Optional(Type.Enum(["always", "on_demand"])),
  audience: Type.Optional(Audience),
  alwaysFor: Type.Optional(Audience),
};
interface Delivered {
  readonly activation?: "always" | "on_demand";
  readonly audience?: Audience;
  readonly alwaysFor?: Audience;
}

/** One match is enough, so the ways in are joined with "or". */
function people({ admins, roles, groups, scopes, warehouse }: Audience): string {
  const ways = [
    ...(admins === true ? ["admins"] : []),
    ...(roles ?? []).map((role) => `${role}s`),
    ...(groups ?? []).map((group) => `the group ${group}`),
    ...(scopes ?? []).map((scope) => `anyone with ${scope} access`),
    ...(warehouse === true ? ["anyone who can query the warehouse"] : []),
  ];
  return ways.length === 0 ? "nobody" : listed(ways, "or");
}

const readers = ({ audience }: Delivered): string =>
  audience === undefined
    ? "anyone who can open what it’s about"
    : `${people(audience)}, if they can open what it’s about`;

function inclusion({ activation, alwaysFor }: Delivered): string {
  if (activation !== "always") {
    return "only when Dipper looks it up";
  }
  return alwaysFor === undefined
    ? "in every chat and connected AI app, for everyone who can read it"
    : `in every chat and connected AI app of ${people(alwaysFor)}, if they can read it`;
}

/** Whether it is included on its own, or only some may read it. */
export const isLimited = ({ activation, audience }: Delivered): boolean =>
  activation === "always" || audience !== undefined;

/** Each setting, with what it is today when publishing changes it. */
export function deliveryLines(next: Delivered, live?: Delivered): string[] {
  const line = (name: string, say: (of: Delivered) => string): string => {
    const now = say(next);
    const today = live === undefined ? now : say(live);
    return `${name}: ${now}${today === now ? "" : ` (today: ${today})`}`;
  };
  return [line("Can read it", readers), line("Included", inclusion)];
}
