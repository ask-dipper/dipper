import { type Workbook, WorkbookCell } from "@dipper/contracts";
import { Value } from "typebox/value";
import { CommandError } from "../../errors.ts";

export function hasFormulas(book: Workbook): boolean {
  return book.sheets.some((sheet) =>
    Object.values(sheet.cells).some((cell) => cell.formula !== undefined),
  );
}

/**
 * Whether a formula may give another result each time. The names count anywhere, as the engine also
 * takes "NOW ()" and a function passed by its name. They count in quotes too: the engine has its own
 * rules for what a quote starts, and a needless calculation is better than an old time.
 */
export function changesByItself(book: Workbook): boolean {
  return book.sheets.some((sheet) =>
    Object.values(sheet.cells).some(
      ({ formula }) =>
        formula !== undefined && /\b(?:NOW|TODAY|RAND|RANDBETWEEN|RANDARRAY)\b/i.test(formula),
    ),
  );
}

export function applyFormulas(
  book: Workbook,
  changes: { sheetId: string; address: string; formula: string }[],
): void {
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
