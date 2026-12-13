import { type Workbook, type WorkbookOp, WorkbookCell, SheetId } from "@dipper/contracts";
import Type from "typebox";
import { Value } from "typebox/value";
import { CommandError } from "../../errors.ts";
import { workbookWorker } from "./worker.ts";
import type { LineOp } from "./lines.ts";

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
  if (
    !book.sheets.some((sheet) =>
      Object.values(sheet.cells).some((cell) => cell.formula !== undefined),
    )
  ) {
    return;
  }
  const changes = await workbookWorker(
    new URL("./references-worker.ts", import.meta.url),
    { book, op },
    updates,
  );
  for (const { sheetId, address, formula } of changes) {
    const sheet = book.sheets.find((item) => item.id === sheetId);
    const cell = sheet?.cells[address];
    if (!sheet || !cell || !Value.Check(WorkbookCell, { ...cell, formula })) {
      throw new CommandError(
        "invalid_input",
        `Check the formula at ${sheet?.name ?? sheetId}!${address}. It must fit in 4,096 characters.`,
      );
    }
    sheet.cells[address] = { ...cell, formula };
  }
}
