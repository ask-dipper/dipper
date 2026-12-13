// Unpublished work stays in the client's private data directory, beside drafts. Each operation
// closes its connection. A transaction never awaits a network request or a read of the repo.
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { Static, TSchema } from "typebox";
import { Value } from "typebox/value";
import type { Context } from "../command.ts";
import { CommandError } from "../errors.ts";
import { preparePrivateSqliteSync } from "../private-files.ts";

export type Library = Pick<Context, "libraryDir">;

function connection<T>(context: Library, work: (db: DatabaseSync) => T): T {
  const dir = context.libraryDir;
  if (dir === undefined) {
    throw new CommandError("not_set_up", "Set Dipper’s data directory to keep this work.");
  }
  const path = join(dir, "library.sqlite");
  preparePrivateSqliteSync(path);
  const db = new DatabaseSync(path, { timeout: 5000 });
  try {
    db.exec(`CREATE TABLE IF NOT EXISTS records (
    domain TEXT NOT NULL, id TEXT NOT NULL, body TEXT NOT NULL,
    PRIMARY KEY (domain, id)) WITHOUT ROWID`);
    return work(db);
  } finally {
    db.close();
  }
}

/** Synchronous read, check and replace. Closing rolls back the whole write on any failure. */
export function changeLibrary<T>(context: Library, work: (db: DatabaseSync) => T): T {
  return connection(context, (db) => {
    db.exec("BEGIN IMMEDIATE");
    const result = work(db);
    db.exec("COMMIT");
    return result;
  });
}

function parsed<S extends TSchema>(schema: S, body: unknown): Static<S> {
  if (typeof body === "string") {
    const value: unknown = JSON.parse(body);
    if (Value.Check(schema, value)) {
      return value;
    }
  }
  throw new CommandError(
    "invalid_file",
    "Dipper couldn't read a saved record. Check the library backup.",
  );
}

interface Records<T> {
  get(db: DatabaseSync, id: string): T | undefined;
  all(db: DatabaseSync): T[];
  entries(db: DatabaseSync): { id: string; value: T }[];
  find(context: Library, id: string): T | undefined;
  list(context: Library): T[];
  put(db: DatabaseSync, id: string, value: T): void;
  remove(db: DatabaseSync, id: string): void;
}

/** A typed row per save, checklist, note, etc. Keys are always bound parameters. */
export function records<S extends TSchema>(domain: string, schema: S): Records<Static<S>> {
  function entries(db: DatabaseSync) {
    return db
      .prepare("SELECT id,body FROM records WHERE domain=?")
      .all(domain)
      .map((row) => ({ id: String(row["id"]), value: parsed(schema, row["body"]) }));
  }
  const all = (db: DatabaseSync) => entries(db).map((row) => row.value);
  function get(db: DatabaseSync, id: string) {
    const row = db.prepare("SELECT body FROM records WHERE domain=? AND id=?").get(domain, id);
    return row === undefined ? undefined : parsed(schema, row["body"]);
  }
  return {
    get,
    all,
    entries,
    list: (ctx: Library) => (ctx.libraryDir === undefined ? [] : connection(ctx, all)),
    find: (ctx: Library, id: string) =>
      ctx.libraryDir === undefined ? undefined : connection(ctx, (db) => get(db, id)),
    put: (db: DatabaseSync, id: string, value: Static<S>) => {
      if (!Value.Check(schema, value)) {
        throw new Error(`Invalid ${domain} record.`);
      }
      db.prepare(
        `INSERT INTO records(domain,id,body) VALUES (?,?,?)
     ON CONFLICT(domain,id) DO UPDATE SET body=excluded.body`,
      ).run(domain, id, JSON.stringify(value));
    },
    remove: (db: DatabaseSync, id: string) => {
      db.prepare("DELETE FROM records WHERE domain=? AND id=?").run(domain, id);
    },
  };
}
