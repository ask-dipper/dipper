import type { DatabaseSync } from "node:sqlite";
import { join } from "node:path";
import { existsSync } from "node:fs";
import type { Context } from "../command.ts";
import { changeLibrary, records, type Library } from "../library/db.ts";
import { WorkingRow } from "./working-schema.ts";

export const working = records("working", WorkingRow);
export const sevenDays = 7 * 24 * 60 * 60 * 1000;

export function discardWorking(db: DatabaseSync, rows: WorkingRow[]): void {
  if (rows.length === 0) {
    return;
  }
  db.exec("PRAGMA secure_delete=ON");
  for (const row of rows) {
    working.remove(db, row.id);
  }
}
export function expireWorking(ctx: Library & Pick<Context, "now">): void {
  if (ctx.libraryDir === undefined) {
    return;
  }
  const now = ctx.now().toISOString();
  if (!working.list(ctx).some((row) => row.expiresAt <= now)) {
    return;
  }
  changeLibrary(ctx, (db) => {
    discardWorking(
      db,
      working.all(db).filter((row) => row.expiresAt <= now),
    );
  });
}
/** Sweep on server startup and while idle. Every access also enforces the exact deadline. */
export function sweepWorking(dataDir: string | undefined, now: () => Date): void {
  if (dataDir === undefined) {
    return;
  }
  const libraryDir = join(dataDir, "library");
  if (existsSync(join(libraryDir, "library.sqlite"))) {
    expireWorking({ libraryDir, now });
  }
}

export function eraseWorking(db: DatabaseSync, row: WorkingRow): void {
  discardWorking(db, [row]);
}
