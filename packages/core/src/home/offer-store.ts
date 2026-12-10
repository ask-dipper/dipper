// What each person did with Home's things to do (concept/interface.md#things-to-do): the ones
// they marked done or hid, and whether they hid the list of first things. It lives in the stack's
// Postgres beside the pins, and whoever starts a surface hands the store to commands.
import Type, { type Static } from "typebox";
import { rowsOf, type Sql } from "../db/sql.ts";

/** What stands for the whole list of first things, which no thing's id can be. */
export const START_LIST = "start";

const Mark = Type.Object({
  thing: Type.String(),
  state: Type.Union([Type.Literal("done"), Type.Literal("hidden")]),
});
export type HomeMark = Static<typeof Mark>;

/** Where the marks live. People are emails in lowercase, and times are ISO 8601 instants. */
export interface HomeOfferStore {
  /** Marks the thing for the person. A thing already done stays done. */
  readonly mark: (person: string, mark: HomeMark, at: string) => Promise<void>;
  /** The person's marks. */
  readonly list: (person: string) => Promise<HomeMark[]>;
}

const MARK = `INSERT INTO home_offer (person, thing, state, marked_at) VALUES ($1, $2, $3, $4)
  ON CONFLICT (person, thing) DO UPDATE SET state = EXCLUDED.state, marked_at = EXCLUDED.marked_at
  WHERE home_offer.state <> 'done'`;
const MARKS = `SELECT thing, state FROM home_offer WHERE person = $1 ORDER BY thing COLLATE "C"`;

/** The marks in Postgres: one row for each thing a person marked. */
export function sqlHomeOffers(sql: Sql): HomeOfferStore {
  return {
    mark: async (person, { thing, state }, at) => {
      await sql.query(MARK, [person, thing, state, at]);
    },
    list: async (person) => rowsOf(Mark, (await sql.query(MARKS, [person])).rows),
  };
}

/** The marks in memory. */
export function memoryHomeOffers(): HomeOfferStore {
  const marks = new Map<string, Map<string, HomeMark["state"]>>();
  return {
    mark: async (person, { thing, state }) => {
      const mine = marks.get(person) ?? new Map<string, HomeMark["state"]>();
      if (mine.get(thing) !== "done") {
        mine.set(thing, state);
      }
      marks.set(person, mine);
      return Promise.resolve();
    },
    list: async (person) =>
      Promise.resolve(
        [...(marks.get(person) ?? [])]
          .map(([thing, state]) => ({ thing, state }))
          .toSorted((a, b) => (a.thing < b.thing ? -1 : 1)),
      ),
  };
}
