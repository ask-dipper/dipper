// App settings, access, sheet metadata and all nonstandard YAML always go
// through the app's YAML parser. Only a regular map of authored cells can be
// read separately, when opening a file or replacing the entire workbook.
import { WorkbookCell } from "@dipper/contracts";
import Type from "typebox";
import { Compile } from "typebox/compile";
import { isMap, isSeq, parseDocument, type Document } from "yaml";
import { nativeBinding } from "../../native/file.ts";

const binding = Compile(Type.Object({ readCells: Type.Function([Type.String()], Type.Unknown()) }));
const block = Compile(Type.Object({ data: Type.String(), length: Type.Integer({ minimum: 1 }) }));
const cells = Compile(Type.Record(Type.String(), WorkbookCell));
const marker = "\n      cells:\n";
const empty = "        {}\n";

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

function readBlock(text: string, start: number): Document | undefined {
  const addon = nativeBinding();
  const result = binding.Check(addon) ? addon.readCells(text.slice(start)) : undefined;
  if (!block.Check(result) || start + result.length > text.length) {
    return undefined;
  }
  const doc = parseDocument(text.slice(0, start) + empty + text.slice(start + result.length));
  if (doc.errors.length || doc.warnings.length || doc.directives.yaml.version !== "1.2") {
    return undefined;
  }
  const sheet = sheetAt(doc, start + empty.indexOf("{"));
  if (!sheet) {
    return undefined;
  }
  const data: unknown = JSON.parse(result.data);
  if (!cells.Check(data)) {
    return undefined;
  }
  sheet.set("cells", data);
  return doc;
}

/** Leave anchors and aliases together, and reparse the original on any
 * uncertainty so diagnostics always name the right line and column. */
export function workbookDocument(text: string): Document {
  if (
    text.length >= 16_384 &&
    text.includes("\nworkbook:") &&
    !text.includes("&") &&
    text.isWellFormed()
  ) {
    const index = text.indexOf(marker);
    if (index >= 0) {
      return readBlock(text, index + marker.length) ?? parseDocument(text);
    }
  }
  return parseDocument(text);
}
