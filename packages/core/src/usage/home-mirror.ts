// The Home mirror in a DuckDB file in the stack's data folder: Dipper's own state, like the stores
// beside it, holding only what Cube answered. DuckDB lets one process write a file, so only the
// web server opens it: the CLI reads Cube itself.
import { rename } from "node:fs/promises";
import { join } from "node:path";
import type { DuckDBConnection } from "@duckdb/node-api";
import { Value } from "typebox/value";
import { privateDirectory, restrictDirectory, restrictExisting } from "../private-files.ts";
import { ifMissing } from "../repo/files.ts";
import { openDuckDB } from "../db/duckdb.ts";
import { daysKey, MirroredTile, type HomeMirror, type TileKey } from "../home/mirror/store.ts";

/**
 * home_tile holds one row a tile: its metric, its days as daysKey writes them, the client's day
 * it was read on, and the tile as JSON. home_refresh holds when each refresh started.
 */
const TABLES = [
  `CREATE TABLE IF NOT EXISTS home_tile (
    metric VARCHAR NOT NULL,
    days VARCHAR NOT NULL,
    today DATE NOT NULL,
    tile VARCHAR NOT NULL,
    read_at TIMESTAMPTZ NOT NULL,
    PRIMARY KEY (metric, days, today)
  )`,
  `CREATE TABLE IF NOT EXISTS home_refresh (started_at TIMESTAMPTZ NOT NULL)`,
];

const GET = `SELECT tile FROM home_tile WHERE metric = $1 AND days = $2 AND today = $3::DATE`;
const PUT = `INSERT OR REPLACE INTO home_tile (metric, days, today, tile, read_at)
  VALUES ($1, $2, $3::DATE, $4, $5::TIMESTAMPTZ)`;
const PRUNE = `DELETE FROM home_tile WHERE today < $1::DATE`;
const REFRESHED = `SELECT strftime(max(started_at) AT TIME ZONE 'UTC', '%Y-%m-%dT%H:%M:%S.%gZ') FROM home_refresh`;
const FORGET = `DELETE FROM home_refresh`;
const MARK = `INSERT INTO home_refresh VALUES ($1::TIMESTAMPTZ)`;

/** The first value of the first row, or undefined when there is no row or it holds null. */
async function first(
  connection: DuckDBConnection,
  sql: string,
  values: string[] = [],
): Promise<string | undefined> {
  const result = await connection.runAndReadAll(sql, values);
  const value: unknown = result.getRowsJson()[0]?.[0];
  return typeof value === "string" ? value : undefined;
}

/** A tile as it was written, or undefined for one an older Dipper wrote in another shape. */
function tileOf(text: string | undefined): MirroredTile | undefined {
  if (text === undefined) {
    return undefined;
  }
  const tile: unknown = JSON.parse(text);
  return Value.Check(MirroredTile, tile) ? tile : undefined;
}

async function mirrorFiles(path: string) {
  await restrictDirectory(`${path}.tmp`).catch(ifMissing(undefined));
  const database = await restrictExisting(path);
  const journal = await restrictExisting(`${path}.wal`);
  return { database, journal };
}

/**
 * DuckDB can recreate its journal and temporary files while running. Protect their directory,
 * leaving the stack's other mounts alone. Move any old journal first, with the database last,
 * so an interrupted move can resume. Refuse to combine two copies of either file.
 */
export async function privateHomeMirror(dataDir: string): Promise<HomeMirror> {
  const folder = join(dataDir, "home-mirror");
  const name = "home-mirror.duckdb";
  const legacy = join(dataDir, name);
  const path = join(folder, name);
  await privateDirectory(folder);
  const old = await mirrorFiles(legacy);
  const next = await mirrorFiles(path);
  if (old.database) {
    if (next.database || (old.journal && next.journal)) {
      throw new Error("The Home mirror has conflicting database or journal files.");
    }
    if (old.journal) {
      await rename(`${legacy}.wal`, `${path}.wal`);
    }
    await rename(legacy, path);
  } else if (old.journal || (next.journal && !next.database)) {
    throw new Error("The Home mirror has a journal without a database.");
  }
  return duckdbMirror(path);
}

/** Opens the mirror in the file, making the file and its tables if they are missing. */
export async function duckdbMirror(path: string): Promise<HomeMirror> {
  using setup = new DisposableStack();
  // These are single-row lookups and writes. Keep no parallel scan workers idle.
  const connection = await openDuckDB(setup, path, {
    threads: "1",
    enable_external_access: "false",
  });
  for (const table of TABLES) {
    await connection.run(table);
  }
  if (path !== ":memory:") {
    await restrictExisting(path);
    await restrictExisting(`${path}.wal`);
  }
  const keyOf = ({ metric, range, today }: TileKey) => [metric, daysKey(range), today];
  const resources = setup.move();
  return {
    get: async (key) => tileOf(await first(connection, GET, keyOf(key))),
    put: async (key, tile, at) => {
      await connection.run(PUT, [...keyOf(key), JSON.stringify(tile), at]);
    },
    prune: async (today) => {
      await connection.run(PRUNE, [today]);
    },
    refreshedAt: async () => first(connection, REFRESHED),
    markRefreshed: async (at) => {
      await connection.run(FORGET);
      await connection.run(MARK, [at]);
    },
    close: () => {
      resources.dispose();
    },
  };
}
