// The scheduled passes in the stack's Postgres. Leases use the database's clock, so two machines
// whose clocks differ still take turns.
import Type from "typebox";
import { instant, rowsOf, type Sql } from "../db/sql.ts";
import { PassRecord, type PassStore } from "./pass-store.ts";

const UNTIL = "now() + $3::int * interval '1 millisecond'";
const CLAIM = `INSERT INTO schedule_lease (name, holder, until) VALUES ($1, $2, ${UNTIL})
  ON CONFLICT (name) DO UPDATE SET holder = EXCLUDED.holder, until = EXCLUDED.until
  WHERE schedule_lease.holder = EXCLUDED.holder OR schedule_lease.until <= now()
  RETURNING name`;
const RENEW = `UPDATE schedule_lease SET until = ${UNTIL} WHERE name = $1 AND holder = $2`;
const RELEASE = `DELETE FROM schedule_lease WHERE name = $1 AND holder = $2`;
const HELD = `SELECT name FROM schedule_lease WHERE until > now() ORDER BY name COLLATE "C"`;

const STARTED = `INSERT INTO schedule_pass (pass, started_at) VALUES ($1, $2)
  ON CONFLICT (pass) DO UPDATE SET started_at = EXCLUDED.started_at`;
const ENDED = `UPDATE schedule_pass SET started_at = $2, ended_at = $3,
    succeeded_at = CASE WHEN $4::boolean THEN $2 ELSE succeeded_at END,
    acted_at = CASE WHEN $5::boolean THEN $2 ELSE acted_at END,
    error = coalesce($6::text, error),
    error_at = CASE WHEN $6::text IS NULL THEN error_at ELSE $3 END
  WHERE pass = $1`;
const LIST = `SELECT pass, ${instant("started_at")} AS "startedAt",
    ${instant("ended_at")} AS "endedAt", ${instant("succeeded_at")} AS "succeededAt",
    ${instant("acted_at")} AS "actedAt", error, ${instant("error_at")} AS "errorAt"
  FROM schedule_pass ORDER BY pass COLLATE "C"`;

const Named = Type.Object({ name: Type.String() });

export function sqlPasses(sql: Sql): PassStore {
  return {
    claim: async (name, holder, ms) => (await sql.query(CLAIM, [name, holder, ms])).rows.length > 0,
    renew: async (name, holder, ms) => {
      await sql.query(RENEW, [name, holder, ms]);
    },
    release: async (name, holder) => {
      await sql.query(RELEASE, [name, holder]);
    },
    held: async () => rowsOf(Named, (await sql.query(HELD)).rows).map(({ name }) => name),
    started: async (pass, at) => {
      await sql.query(STARTED, [pass, at]);
    },
    ended: async (pass, { startedAt, endedAt, ok, acted, error }) => {
      await sql.query(ENDED, [pass, startedAt, endedAt, ok, acted, error ?? null]);
    },
    list: async () => rowsOf(PassRecord, (await sql.query(LIST)).rows),
  };
}
