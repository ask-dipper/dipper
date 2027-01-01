import { troubleWith, type Workbook, type WorkbookSheet } from "@dipper/contracts";
import type { Context } from "../../command.ts";
import { warehouse } from "./warehouse/results.ts";

export function warningsFor(book: Workbook): string[] {
  return book.sheets.flatMap((sheet) =>
    troubleWith(sheet).map((message) => `${sheet.name} · ${message}`),
  );
}

/** Build a per-reader copy with the warehouse tabs filled in. Their rows never go into the repo or draft. */
export async function materialize(context: Context, id: string, book: Workbook): Promise<Workbook> {
  if (book.sheets.every((sheet) => sheet.kind === "sheet")) {
    return book;
  }
  const sheets: WorkbookSheet[] = [];
  for (const sheet of book.sheets) {
    sheets.push(sheet.kind === "warehouse" ? await warehouse(context, id, sheet) : sheet);
  }
  return { ...book, sheets };
}
