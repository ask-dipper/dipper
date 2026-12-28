// App settings, access, sheet metadata and all nonstandard YAML always go
// through the app's YAML parser. Only a regular map of authored cells can be
// read separately, when opening a file or replacing the entire workbook.
import { MAX_SHEETS, WorkbookCell } from "@dipper/contracts";
import Type from "typebox";
import { Compile } from "typebox/compile";
import { isMap, isSeq, parseDocument, type Document } from "yaml";
import { nativeBinding } from "../../native/file.ts";

const binding = Compile(
  Type.Object({ readCellBlocks: Type.Function([Type.String()], Type.Unknown()) }),
);
const block = Type.Object({ data: Type.String(), offset: Type.Integer({ minimum: 0 }) });
const workbook = Compile(
  Type.Object({
    yaml: Type.String(),
    blocks: Type.Array(block, { minItems: 1, maxItems: MAX_SHEETS }),
  }),
);
const cells = Compile(Type.Record(Type.String(), WorkbookCell));

/** The empty map must be exactly at the source position we substituted, in
 * a real workbook sheet. Text resembling a sheet can also occur inside a
 * multiline description or a different part of the app. */
function sheetAt(doc: Document, offset: number) {
  const sheets = doc.getIn(["workbook", "sheets"], true);
  if (!isSeq(sheets) || sheets.flow === true) {
    return undefined;
  }
  for (const sheet of sheets.items) {
    if (!isMap(sheet) || sheet.flow === true) {
      continue;
    }
    const map = sheet.get("cells", true);
    if (isMap(map) && map.items.length === 0 && map.range?.[0] === offset) {
      return sheet;
    }
  }
  return undefined;
}

function readBlocks(text: string): Document | undefined {
  const addon = nativeBinding();
  const result = binding.Check(addon) ? addon.readCellBlocks(text) : undefined;
  if (!workbook.Check(result)) {
    return undefined;
  }
  const doc = parseDocument(result.yaml);
  if (doc.errors.length || doc.warnings.length || doc.directives.yaml.version !== "1.2") {
    return undefined;
  }
  for (const { offset, data } of result.blocks) {
    const sheet = sheetAt(doc, offset);
    if (!sheet) {
      return undefined;
    }
    const values: unknown = JSON.parse(data);
    if (!cells.Check(values)) {
      return undefined;
    }
    sheet.set("cells", values);
  }
  return doc;
}

/** Reparse the original on any uncertainty so diagnostics always name
 * the right line and column, even after a large sheet. */
export function workbookDocument(text: string): Document {
  if (
    text.length >= 16_384 &&
    text.includes("\nworkbook:") &&
    text.includes("\n      cells:\n") &&
    text.isWellFormed()
  ) {
    return readBlocks(text) ?? parseDocument(text);
  }
  return parseDocument(text);
}
