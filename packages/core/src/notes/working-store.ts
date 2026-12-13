import type { DatabaseSync } from "node:sqlite";
import { join } from "node:path";
import { existsSync } from "node:fs";
import type { Context } from "../command.ts";
import { personOf } from "../commands/person.ts";
import { changeLibrary, records, type Library } from "../library/db.ts";
import { WorkingRow } from "./working-schema.ts";
import { ownedBy, removeOwned } from "./lifecycle.ts";

export const working = records("working", WorkingRow);
export const sevenDays = 7 * 24 * 60 * 60 * 1000;

function discard(db: DatabaseSync, rows: WorkingRow[]) {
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
    discard(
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

/** A deleted conversation loses all of its temporary leads. Only approved notes may
 * be preserved by inbound references, with the original private audience. */
export function clearConversation(ctx: Context, conversation: string): void {
  if (ctx.libraryDir === undefined) {
    return;
  }
  const owner = personOf(ctx);
  changeLibrary(ctx, (db) => {
    discard(
      db,
      working.all(db).filter((row) => row.owner === owner && row.conversation === conversation),
    );
    removeOwned(db, [`conversation:${conversation}`], ownedBy(owner));
  });
}
export function eraseWorking(db: DatabaseSync, row: WorkingRow): void {
  discard(db, [row]);
}
