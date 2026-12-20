// Validate the whole CSV, retaining just the sample a chat or draft can show.
// Keep this separate from the parser shared with the spreadsheet in the browser.
import Type from "typebox";
import { Compile } from "typebox/compile";
import { nativeBinding } from "../native/file.ts";
import { parseCsv, SEED_PREVIEW_ROWS, type Summary } from "./seed-csv.ts";

const binding = Compile(
  Type.Object({
    previewCsv: Type.Function([Type.String(), Type.Integer()], Type.Unknown()),
  }),
);
const row = Type.Array(Type.String());
const sample = Compile(
  Type.Object({
    header: row,
    firstRows: Type.Array(row),
    rows: Type.Integer({ minimum: 0 }),
  }),
);

export function previewCsv(text: string, limit = SEED_PREVIEW_ROWS): Summary {
  // Loading the addon costs more than reading a short paste.
  if (text.length >= 128 * 1024 && text.isWellFormed()) {
    const addon = nativeBinding();
    if (binding.Check(addon)) {
      const result = addon.previewCsv(text, limit);
      if (sample.Check(result) && result.firstRows.length === Math.min(limit, result.rows)) {
        const { header, firstRows, rows } = result;
        return { header, firstRows, rows, columns: header.length };
      }
    }
  }
  const table = parseCsv(text);
  const header = table[0] ?? [];
  return {
    header,
    columns: header.length,
    rows: Math.max(0, table.length - 1),
    firstRows: table.slice(1, limit + 1),
  };
}
