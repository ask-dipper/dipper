import { type Workbook, type WorkbookOp, SheetId } from "@dipper/contracts";
import Type from "typebox";
import { Value } from "typebox/value";
import { CommandError } from "../../errors.ts";
import { workbookWorker } from "./worker.ts";
import type { LineOp } from "./lines.ts";
import { applyFormulas, hasFormulas } from "./formula-cells.ts";

const Updates = Type.Array(
  Type.Object({
    sheetId: SheetId,
    address: Type.String(),
    formula: Type.String(),
  }),
);

function updates(raw: unknown) {
  if (Value.Check(Updates, raw)) {
    return raw;
  }
  if (Value.Check(Type.Object({ problem: Type.String() }), raw)) {
    throw new CommandError("invalid_input", raw.problem);
  }
  throw new CommandError("upstream", "Couldn’t read the updated spreadsheet references.");
}

export async function rewriteReferences(
  book: Workbook,
  op: LineOp | Extract<WorkbookOp, { op: "renameSheet" }>,
): Promise<void> {
  if (!hasFormulas(book)) {
    return;
  }
  const changes = await workbookWorker(new URL("./references-worker.ts", import.meta.url), {
    data: { book, op },
    parse: updates,
    signal: undefined,
  });
  applyFormulas(book, changes);
}
