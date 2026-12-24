// A CSV as a spreadsheet tab (concept/spreadsheets.md): the importCsv op, and the preview the page
// draws before it sends one, read the text the same way.
import {
  addressOf,
  MAX_WORKBOOK_BYTES,
  MAX_WORKBOOK_CELLS,
  SHEET_COLUMNS,
  SHEET_ROWS,
  type WorkbookCell,
  type WorkbookSheet,
} from "@dipper/contracts";
import { parseCsv } from "../../dbt/seed-csv.ts";
import { CommandError } from "../../errors.ts";

type Column = "Number" | "Percent" | "Boolean" | "Text";

export interface CsvSheet {
  readonly header: string[];
  readonly columns: Column[];
  readonly rows: string[][];
  readonly cells: WorkbookSheet["cells"];
}

const refused = (message: string) => new CommandError("invalid_input", message);

function checkTable(header: string[], rows: string[][]) {
  if (!header.some((name) => name.trim() !== "") || rows.length === 0) {
    throw refused("Include a header and at least one data row.");
  }
  if (header.length > SHEET_COLUMNS || rows.length >= SHEET_ROWS) {
    throw refused("Trim the CSV to 52 columns and 1,000 rows, including the header.");
  }
  for (const [i, row] of rows.entries()) {
    if (row.length !== header.length) {
      throw refused(
        `Row ${String(i + 2)} has ${String(row.length)} fields. Match the ${String(
          header.length,
        )} columns in the header or quote commas inside a value.`,
      );
    }
  }
}

// Infer a single type from every nonempty value. Leave possible IDs, dates and formulas literal.
function typeOf(value: string): Column {
  if (/^(?:true|false)$/iu.test(value)) {
    return "Boolean";
  }
  if (!/^-?(?:0|[1-9]\d*)(?:\.\d+)?%?$/u.test(value) || value.replaceAll(/\D/gu, "").length > 15) {
    return "Text";
  }
  return value.endsWith("%") ? "Percent" : "Number";
}

function columnType(rows: string[][], column: number): Column {
  let type: Column | undefined;
  for (const row of rows) {
    const value = row[column];
    if (value !== undefined && value !== "") {
      const found = typeOf(value);
      if (type && found !== type) {
        return "Text";
      }
      type = found;
    }
  }
  return type ?? "Text";
}

function convert(text: string, type: Column): WorkbookCell {
  switch (type) {
    case "Percent": {
      const number = text.slice(0, -1);
      const digits = number.split(".")[1]?.length ?? 0;
      return {
        value: Number(`${number}e-2`),
        format: digits === 0 ? "0%" : `0.${"0".repeat(digits)}%`,
      };
    }
    case "Number":
      return { value: Number(text) };
    case "Boolean":
      return { value: text.toLowerCase() === "true" };
    case "Text":
      return { text };
  }
}

function contents(table: string[][], columns: Column[]): WorkbookSheet["cells"] {
  const cells: WorkbookSheet["cells"] = {};
  for (const [r, row] of table.entries()) {
    for (const [c, text] of row.entries()) {
      if (text === "") {
        continue;
      }
      const address = addressOf(r, c);
      if (text.length > 8192) {
        throw refused(`Shorten ${address} to 8,192 characters or fewer.`);
      }
      cells[address] = r === 0 ? { text, bold: true } : convert(text, columns[c] ?? "Text");
    }
  }
  return cells;
}

/**
 * Reads CSV text into a sheet's cells: its header in bold, and every column typed from all its
 * values, so an ID, a date, or text that looks like a formula stays as written. `available` is how
 * many more cells the spreadsheet can hold. Throws invalid_input, saying what to change.
 */
export function csvSheet(csv: string, available = MAX_WORKBOOK_CELLS): CsvSheet {
  if (new TextEncoder().encode(csv).length > MAX_WORKBOOK_BYTES) {
    throw refused("Choose a CSV up to 500 KB. Split a larger file or remove columns.");
  }
  if (csv.includes("\u0000")) {
    throw refused("Save the file as a UTF-8 CSV, then choose it again.");
  }
  const table = parseCsv(csv, { strictQuotes: true });
  const [header = [], ...rows] = table;
  checkTable(header, rows);
  const columns = header.map((_, i) => columnType(rows, i));
  const cells = contents(table, columns);
  const count = Object.keys(cells).length;
  if (count > available) {
    throw refused(
      `This CSV needs ${count.toLocaleString("en-US")} cells. Only ${available.toLocaleString(
        "en-US",
      )} remain. Remove rows or clear cells in the workbook.`,
    );
  }
  if (new TextEncoder().encode(JSON.stringify(cells)).length > MAX_WORKBOOK_BYTES) {
    throw refused("These cells exceed 500 KB. Remove rows or shorten long values.");
  }
  return { header, rows, columns, cells };
}
