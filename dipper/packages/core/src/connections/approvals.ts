// Which functions a person lets change other tools without asking again, until the function's code
// changes (concept/connections.md#making-changes), in the stack's Postgres beside their other
// choices. A yes covers only that person's own runs.
import Type, { type Static } from "typebox";
import { instant, rowsOf, type Sql } from "../db/sql.ts";

export const FunctionApproval = Type.Object({
  function: Type.String(),
  code: Type.String({ description: "Names the code it covers. Other code asks again." }),
  limit: Type.Integer({ description: "The most changes a run may make without asking." }),
  dataWithinHours: Type.Integer({
    description: "The oldest data a run may decide on without asking, in hours.",
  }),
  at: Type.String({ description: "When the person allowed it." }),
});
export type FunctionApproval = Static<typeof FunctionApproval>;

/** Where the approvals live, one for each person and function. People are emails in lowercase. */
export interface FunctionApprovalStore {
  readonly list: (person: string) => Promise<readonly FunctionApproval[]>;
  /** Keeps the newest yes for a function in place of an earlier one. */
  readonly set: (person: string, approval: FunctionApproval) => Promise<void>;
  /** Whether there was one to remove. */
  readonly remove: (person: string, name: string) => Promise<boolean>;
  /** Drops this person's approvals, so a reused email starts fresh. */
  readonly forgetPerson: (person: string) => Promise<void>;
}

const SET = `INSERT INTO function_approval (person, function, code, change_limit, data_hours, at)
  VALUES ($1, $2, $3, $4, $5, $6)
  ON CONFLICT (person, function) DO UPDATE SET code = EXCLUDED.code,
    change_limit = EXCLUDED.change_limit, data_hours = EXCLUDED.data_hours, at = EXCLUDED.at`;
const LIST = `SELECT function, code, change_limit AS "limit", data_hours AS "dataWithinHours",
    ${instant("at")} AS at
  FROM function_approval WHERE person = $1 ORDER BY function COLLATE "C"`;
const REMOVE = "DELETE FROM function_approval WHERE person = $1 AND function = $2 RETURNING person";

/** The approvals in Postgres. */
export function sqlApprovals(sql: Sql): FunctionApprovalStore {
  return {
    list: async (person) => rowsOf(FunctionApproval, (await sql.query(LIST, [person])).rows),
    set: async (person, { function: name, code, limit, dataWithinHours, at }) => {
      await sql.query(SET, [person, name, code, limit, dataWithinHours, at]);
    },
    remove: async (person, name) => (await sql.query(REMOVE, [person, name])).rows.length > 0,
    forgetPerson: async (person) => {
      await sql.query("DELETE FROM function_approval WHERE person = $1", [person]);
    },
  };
}

/** The approvals in memory. */
export function memoryApprovals(): FunctionApprovalStore {
  const kept = new Map<string, Map<string, FunctionApproval>>();
  return {
    list: async (person) =>
      Promise.resolve(
        [...(kept.get(person)?.values() ?? [])].toSorted((a, b) =>
          a.function < b.function ? -1 : 1,
        ),
      ),
    set: async (person, approval) => {
      kept.set(person, new Map(kept.get(person)).set(approval.function, approval));
      return Promise.resolve();
    },
    remove: async (person, name) => Promise.resolve(kept.get(person)?.delete(name) === true),
    forgetPerson: async (person) => {
      kept.delete(person);
      return Promise.resolve();
    },
  };
}
