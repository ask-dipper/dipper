import Type, { type Static } from "typebox";
import { strict } from "../strict.ts";

export const PublishedBy = Type.Object({ by: Type.String(), at: Type.String() }, strict);
export type PublishedBy = Static<typeof PublishedBy>;
const Related = Type.Object(
  { id: Type.String(), title: Type.String(), installed: Type.Boolean() },
  strict,
);
export const ConnectorSource = Type.Object(
  {
    source: Type.String(),
    title: Type.String(),
    named: Type.Boolean(),
    connection: Type.Optional(Type.String()),
    active: Type.Boolean(),
    key: Type.Enum(["Set", "Missing", "Unknown"] as const),
    form: Type.Boolean(),
    fastest: Type.Optional(Type.String()),
    tables: Type.Array(Type.String()),
    readers: Type.Array(Type.String()),
    readersKnown: Type.Boolean(),
    uses: Type.Array(Related),
    enabled: Type.Optional(PublishedBy),
  },
  strict,
);
export type ConnectorSource = Static<typeof ConnectorSource>;
export const ConnectorView = Type.Object(
  {
    id: Type.String(),
    title: Type.String(),
    available: Type.Boolean(),
    developer: Type.Boolean(),
    sharedKey: Type.Boolean(),
    active: Type.Integer(),
    sources: Type.Array(ConnectorSource),
  },
  strict,
);
export type ConnectorView = Static<typeof ConnectorView>;

export function unused(source: ConnectorSource): boolean {
  return (
    source.active &&
    source.readersKnown &&
    !source.readers.length &&
    !source.uses.some((x) => x.installed)
  );
}
