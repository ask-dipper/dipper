// What an upgrade does with the records earlier drafts left behind: those kept to restore go, and live
// records and open drafts' stay.
import { expect, it } from "bun:test";
import { testDatabases } from "../test/databases.ts";
import { CHANGES, DROP_KEPT_RECORDS } from "./changes.ts";
import { updateSchema } from "./update.ts";

const NAME = "dipper_kept_records_removal_test";
const databases = testDatabases(NAME);

it("deletes only the records kept from drafts", async () => {
  const sql = databases.connect(NAME);
  await updateSchema(sql, CHANGES.slice(0, CHANGES.indexOf(DROP_KEPT_RECORDS)));
  for (const scope of ["live", "draft", "kept"]) {
    await sql.query(
      `INSERT INTO custom_apps.record (app_id, scope, table_name, id, entity_key, data, version,
         created_by, created_at, updated_by, updated_at, kept_at)
       VALUES ('ideas', $1, 'notes', $1, NULL, '{}'::jsonb, 1, 'sam@acme.com', now(),
         'sam@acme.com', now(), CASE WHEN $1 = 'kept' THEN now() END)`,
      [scope],
    );
  }
  await updateSchema(sql);
  const { rows } = await sql.query("SELECT id FROM custom_apps.record ORDER BY id");
  expect(rows).toEqual([{ id: "draft" }, { id: "live" }]);
});
