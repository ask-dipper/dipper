import {
  addressOf,
  MAX_WORKBOOK_BYTES,
  parseCsv,
  SHEET_COLUMNS,
  SHEET_ROWS,
  type WorkbookCell,
  type WorkbookSheet,
} from "@dipper/core/browser";

type Column = "Number" | "Percent" | "Boolean" | "Text";
export interface Snapshot {
  readonly header: string[];
  readonly columns: Column[];
  readonly rows: string[][];
  readonly cells: WorkbookSheet["cells"];
}

async function readText(file: File): Promise<string> {
  if (file.size > MAX_WORKBOOK_BYTES) {
    throw new Error("Choose a CSV up to 500 KB. Split a larger file or remove columns.");
  }
  const bytes = await file.arrayBuffer();
  if (new Uint8Array(bytes).includes(0)) {
    throw new Error("Save the file as a UTF-8 CSV, then choose it again.");
  }
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch (error) {
    throw new Error("Save the file as a UTF-8 CSV, then choose it again.", { cause: error });
  }
}

function checkTable(header: string[], rows: string[][]) {
  if (!header.some((name) => name.trim() !== "") || rows.length === 0) {
    throw new Error("Include a header and at least one data row.");
  }
  if (header.length > SHEET_COLUMNS || rows.length >= SHEET_ROWS) {
    throw new Error("Trim the CSV to 52 columns and 1,000 rows, including the header.");
  }
  for (const [i, row] of rows.entries()) {
    if (row.length !== header.length) {
      throw new Error(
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
        throw new Error(`Shorten ${address} to 8,192 characters or fewer.`);
      }
      cells[address] = r === 0 ? { text, bold: true } : convert(text, columns[c] ?? "Text");
    }
  }
  return cells;
}

export async function readSnapshot(file: File, available: number): Promise<Snapshot> {
  const table = parseCsv(await readText(file), { strictQuotes: true });
  const [header = [], ...rows] = table;
  checkTable(header, rows);
  const columns = header.map((_, i) => columnType(rows, i));
  const cells = contents(table, columns);
  const count = Object.keys(cells).length;
  if (count > available) {
    throw new Error(
      `This CSV needs ${count.toLocaleString("en-US")} cells. Only ${available.toLocaleString(
        "en-US",
      )} remain. Remove rows or clear cells in the workbook.`,
    );
  }
  if (new TextEncoder().encode(JSON.stringify(cells)).length > MAX_WORKBOOK_BYTES) {
    throw new Error("These cells exceed 500 KB. Remove rows or shorten long values.");
  }
  return { header, rows, columns, cells };
}
