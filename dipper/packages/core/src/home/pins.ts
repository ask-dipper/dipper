// Pins (concept/interface.md#home): the apps and hubs each person keeps on their home page. They live in
// the stack's Postgres beside the usage events, and whoever starts a surface hands the store to
// commands, as with tokens.
import Type, { type Static } from "typebox";
import { instant, rowsOf, type Sql } from "../db/sql.ts";
import { isoInstant } from "../schedule/store.ts";

/** An app or a hub a person pinned. */
export const PinnedApp = Type.Object({
  id: Type.String(),
  kind: Type.Optional(Type.Literal("hub", { description: "Set on a hub. An app has none." })),
  /** When the person pinned the app, as an ISO 8601 instant. */
  pinnedAt: Type.String(),
});
export type PinnedApp = Static<typeof PinnedApp>;

/** A hub's pin is kept under this in front of its id, which no app's id can hold. */
export const HUB_PIN = "hub:";

/** Where pins live. People are emails in lowercase, and times are ISO 8601 instants. */
export interface PinStore {
  /** Pins the app for the person. An app they already pinned keeps its place. */
  readonly pin: (person: string, app: string, at: string) => Promise<void>;
  /** Removes the person's pin, if they have one. */
  readonly unpin: (person: string, app: string) => Promise<void>;
  /** The person's pins, in the order they pinned them. */
  readonly list: (person: string) => Promise<PinnedApp[]>;
}

const PIN = `INSERT INTO app_pin (person, app, pinned_at) VALUES ($1, $2, $3)
  ON CONFLICT (person, app) DO NOTHING`;
const UNPIN = `DELETE FROM app_pin WHERE person = $1 AND app = $2`;
const PINS = `SELECT app AS id, ${instant("pinned_at")} AS "pinnedAt"
  FROM app_pin
  WHERE person = $1
  ORDER BY pinned_at, app COLLATE "C"`;

/** Pins in Postgres. */
export function sqlPins(sql: Sql): PinStore {
  return {
    pin: async (person, app, at) => {
      await sql.query(PIN, [person, app, at]);
    },
    unpin: async (person, app) => {
      await sql.query(UNPIN, [person, app]);
    },
    list: async (person) => rowsOf(PinnedApp, (await sql.query(PINS, [person])).rows),
  };
}

/** Orders text by its characters, as Postgres does under the C collation. */
function order(a: string, b: string): number {
  if (a === b) {
    return 0;
  }
  return a < b ? -1 : 1;
}

/** Pins in memory. */
export function memoryPins(): PinStore {
  const pins = new Map<string, PinnedApp[]>();
  return {
    pin: async (person, app, at) => {
      const mine = pins.get(person) ?? [];
      if (!mine.some(({ id }) => id === app)) {
        pins.set(person, [...mine, { id: app, pinnedAt: isoInstant(at) }]);
      }
      return Promise.resolve();
    },
    unpin: async (person, app) => {
      pins.set(
        person,
        (pins.get(person) ?? []).filter(({ id }) => id !== app),
      );
      return Promise.resolve();
    },
    list: async (person) =>
      Promise.resolve(
        (pins.get(person) ?? []).toSorted(
          (a, b) => order(a.pinnedAt, b.pinnedAt) || order(a.id, b.id),
        ),
      ),
  };
}
