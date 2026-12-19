import { DatabaseSync } from "node:sqlite";
import { Type } from "typebox";
import { Value } from "typebox/value";
import { parsedJson } from "./content/blocks.ts";

const reset = Type.Tuple([
  Type.Tuple([
    Type.Literal("s"),
    Type.Tuple([Type.Literal("generation")]),
    Type.Object({ attempt: Type.Integer() }, { additionalProperties: false }),
  ]),
]);
const operations = Type.Array(Type.Array(Type.Unknown()), { minItems: 1 });

function editsDraft(value: unknown): boolean {
  return (
    Value.Check(operations, value) &&
    value.every(
      ([op, path]) =>
        typeof op === "string" &&
        ["a", "s", "p", "d", "t", "m"].includes(op) &&
        Array.isArray(path) &&
        path[0] === "generation" &&
        path[1] === "message" &&
        path.length > 2,
    )
  );
}

/** Pi Durable 1.4 can save a new attempt without a message, followed by edits inside
 * that missing message. Replaying those edits closes the whole session. Walk back only
 * through draft edits: a complete message, a base, or any other change stops the repair. */
function orphanedAfter(db: DatabaseSync, id: number): number | undefined {
  const revisions = db.prepare(`SELECT seq, kind, version, content FROM document_revisions
    WHERE document_id = ? ORDER BY seq DESC`);
  let sawEdit = false;
  for (const { kind, version, content, seq } of revisions.iterate(id)) {
    if (kind !== "delta" || version !== 1 || typeof content !== "string") {
      break;
    }
    const value = parsedJson(content);
    if (sawEdit && Value.Check(reset, value) && typeof seq === "number") {
      return seq;
    }
    if (!editsDraft(value)) {
      break;
    }
    sawEdit = true;
  }
  return undefined;
}

/** Only the latest, temporary pi.live state is affected. Leave the run and its
 * checkpoint to Pi's normal restart handling, and never change conversation entries. */
export function recoverStreams(file: string): void {
  const db = new DatabaseSync(file, { timeout: 5000 });
  try {
    db.exec("BEGIN IMMEDIATE");
    const live = db.prepare(`SELECT id FROM documents WHERE kind = ? AND retired_at IS NULL
      AND EXISTS (SELECT 1 FROM document_revisions WHERE document_id = documents.id AND kind = 'delta')`);
    const discard = db.prepare("DELETE FROM document_revisions WHERE document_id = ? AND seq > ?");
    for (const { id } of live.all(JSON.stringify("pi.live"))) {
      if (typeof id !== "number") {
        continue;
      }
      const after = orphanedAfter(db, id);
      if (after !== undefined) {
        discard.run(id, after);
      }
    }
    db.exec("COMMIT");
  } finally {
    db.close();
  }
}
