import { rectangle, type Workbook, type NamedRange, type WorkbookOp } from "@dipper/contracts";
import { CommandError } from "../../errors.ts";

function nameProblem(book: Workbook, range: NamedRange) {
  const { name, sheetId } = range;
  if (!book.sheets.some((sheet) => sheet.id === sheetId)) {
    return `Move or remove the named range ${name} before removing its sheet.`;
  }
  const area = rectangle(range.range);
  if (!area || area.count > 5000) {
    return "Select up to 5,000 cells, starting at the top left.";
  }
  if (/^(?:[A-Z]{1,3}[0-9]+|R[0-9]*C[0-9]*|TRUE|FALSE|R|C)$/i.test(name)) {
    return "Choose a name that isn't a cell address, TRUE or FALSE.";
  }
  if (
    book.ranges?.some(
      (r) => r !== range && (r.id === range.id || r.name.toLowerCase() === name.toLowerCase()),
    ) === true
  ) {
    return "Choose a unique range name and ID for this spreadsheet.";
  }
  return undefined;
}

export function rangesProblem(book: Workbook): string | undefined {
  if ((book.ranges?.length ?? 0) > 100) {
    return "Use up to 100 named ranges.";
  }
  for (const range of book.ranges ?? []) {
    const problem = nameProblem(book, range);
    if (problem !== undefined) {
      return problem;
    }
  }
  return undefined;
}

export function applyName(
  book: Workbook,
  op: Extract<WorkbookOp, { op: "defineRange" | "removeRange" }>,
): WorkbookOp {
  const ranges = book.ranges ?? [];
  const found = ranges.find((item) => item.id === op.id);
  if (op.op === "removeRange") {
    if (!found || op.sheetId !== found.sheetId) {
      throw new CommandError("invalid_input", "Choose an existing named range on this tab.");
    }
    book.ranges = ranges.filter((item) => item.id !== op.id);
    if (book.ranges.length === 0) {
      Reflect.deleteProperty(book, "ranges");
    }
  } else {
    const { op: _action, ...range } = op;
    book.ranges = found
      ? ranges.map((item) => (item === found ? range : item))
      : [...ranges, range];
  }
  return found
    ? { op: "defineRange", ...found }
    : { op: "removeRange", sheetId: op.sheetId, id: op.id };
}
