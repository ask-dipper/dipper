// A chosen CSV file as the spreadsheet page previews it. Core reads the text, the same way the
// importCsv op does when the person imports it.
import { csvSheet, MAX_WORKBOOK_BYTES, type CsvSheet } from "@dipper/core/browser";

export interface Snapshot extends CsvSheet {
  /** The file's text, as importCsv takes it. */
  readonly csv: string;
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

export async function readSnapshot(file: File, available: number): Promise<Snapshot> {
  const csv = await readText(file);
  return { csv, ...csvSheet(csv, available) };
}
