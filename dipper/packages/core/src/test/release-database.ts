// A database as Dipper 0.18.0 left it, the oldest one Dipper can update (tables/changes.ts).
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type { Queries } from "../db/sql.ts";
import { OLDEST_VERSION } from "../tables/changes.ts";

/** Makes the release's tables in an empty database, and records its version. */
export async function releaseTables(sql: Queries): Promise<void> {
  await sql.query(await readFile(join(import.meta.dirname, "release-0.18.0.sql"), "utf8"));
  await sql.query("INSERT INTO schema_version (version) VALUES ($1)", [OLDEST_VERSION]);
}
