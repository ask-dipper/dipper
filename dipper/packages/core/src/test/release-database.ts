// A database as Dipper 0.18.0 left it, the oldest one Dipper can update (tables/changes.ts).
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type { Queries } from "../db/sql.ts";
import { CHANGES, OLDEST_VERSION } from "../tables/changes.ts";

/** Makes the release's tables in an empty database, and records its version. */
export async function releaseTables(sql: Queries): Promise<void> {
  await sql.query(await readFile(join(import.meta.dirname, "release-0.18.0.sql"), "utf8"));
  await sql.query("INSERT INTO schema_version (version) VALUES ($1)", [OLDEST_VERSION]);
}

/**
 * Applies the changes since the release up to this one, for a test of what one of them did to the
 * workflow engine's table. Change 73 replaced that with jobs.
 */
export async function changesThrough(sql: Queries, version: number): Promise<void> {
  for (const step of CHANGES.slice(0, version - OLDEST_VERSION).flat()) {
    await sql.query(step);
  }
}
