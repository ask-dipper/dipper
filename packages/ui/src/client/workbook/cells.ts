// Project only authored content into the client file. Never send Univer snapshots or formula
// results to the server. A recalculation alone produces no edit.
import { readOnly } from "./structure.ts";
import {
  SHEET_COLUMNS,
  SHEET_ROWS,
  type WorkbookCell,
  type WorkbookSheet,
} from "@dipper/core/browser";
import {
  ABCToNumber,
  BooleanNumber,
  CellValueType,
  ColorKit,
  HorizontalAlign,
  VerticalAlign,
  WrapStrategy,
  numberToABC,
  type ICellData,
  type IStyleData,
  type IRange,
  type IWorkbookData,
  type IWorksheetData,
} from "@univerjs/presets";

const horizontal = {
  left: HorizontalAlign.LEFT,
  center: HorizontalAlign.CENTER,
  right: HorizontalAlign.RIGHT,
};
const vertical = {
  top: VerticalAlign.TOP,
  middle: VerticalAlign.MIDDLE,
  bottom: VerticalAlign.BOTTOM,
};
const wrapping = {
  wrap: WrapStrategy.WRAP,
  clip: WrapStrategy.CLIP,
  overflow: WrapStrategy.OVERFLOW,
};
const YES = BooleanNumber.TRUE;

function toStyle(cell: WorkbookCell): IStyleData {
  const style: IStyleData = {};
  if (cell.format !== undefined) {
    style.n = { pattern: cell.format };
  }
  if (cell.size !== undefined) {
    style.fs = cell.size;
  }
  if (cell.color !== undefined) {
    style.cl = { rgb: cell.color };
  }
  if (cell.fill !== undefined) {
    style.bg = { rgb: cell.fill };
  }
  if (cell.align !== undefined) {
    style.ht = horizontal[cell.align];
  }
  if (cell.vertical !== undefined) {
    style.vt = vertical[cell.vertical];
  }
  applyEmphasis(cell, style);
  return style;
}

function applyEmphasis(cell: WorkbookCell, style: IStyleData) {
  if (cell.wrap !== undefined) {
    style.tb = wrapping[cell.wrap];
  }
  if (cell.italic === true) {
    style.it = YES;
  }
  if (cell.bold === true) {
    style.bl = YES;
  }
  if (cell.underline === true) {
    style.ul = { s: YES };
  }
  if (cell.strike === true) {
    style.st = { s: YES };
  }
}

function toCell(cell: WorkbookCell): ICellData {
  const s = toStyle(cell);
  if (cell.formula !== undefined) {
    return { f: cell.formula, s };
  }
  if (cell.text !== undefined) {
    return { v: cell.text, t: CellValueType.STRING, s };
  }
  if (typeof cell.value === "boolean") {
    return { v: Number(cell.value), t: CellValueType.BOOLEAN, s };
  }
  return cell.value === undefined ? { s } : { v: cell.value, t: CellValueType.NUMBER, s };
}

type Grid = Record<number, Record<number, ICellData>>;

/** Recompute layout locally. Measurements vary by browser and don't belong in the workbook. */
export function autoRows(sheet: WorkbookSheet): IRange[] {
  const rows = new Set<number>();
  for (const [address, cell] of Object.entries(sheet.cells)) {
    if (cell.wrap !== "wrap" && (cell.size ?? 11) <= 11 && cell.text?.includes("\n") !== true) {
      continue;
    }
    const row = address.slice(address.search(/[0-9]/));
    if (sheet.sizes?.rows[row] === undefined) {
      rows.add(Number(row) - 1);
    }
  }
  return [...rows].map((row) => ({
    startRow: row,
    endRow: row,
    startColumn: 0,
    endColumn: SHEET_COLUMNS - 1,
  }));
}

type SheetData = Pick<
  IWorksheetData,
  | "cellData"
  | "rowData"
  | "columnData"
  | "id"
  | "name"
  | "defaultStyle"
  | "rowCount"
  | "columnCount"
  | "defaultRowHeight"
  | "defaultColumnWidth"
>;

function sheetSizes(sizes: WorkbookSheet["sizes"]) {
  const rowData: IWorksheetData["rowData"] = {};
  const columnData: IWorksheetData["columnData"] = {};
  for (const [row, h] of Object.entries(sizes?.rows ?? {})) {
    rowData[Number(row) - 1] = { h, ia: BooleanNumber.FALSE };
  }
  for (const [column, w] of Object.entries(sizes?.columns ?? {})) {
    columnData[ABCToNumber(column)] = { w };
  }
  return { rowData, columnData };
}

export function sheetData(sheet: WorkbookSheet, family: string, readOnlyFill?: string): SheetData {
  const cellData: Grid = {};
  for (const [address, cell] of Object.entries(sheet.cells)) {
    const split = address.search(/[0-9]/);
    const row = Number(address.slice(split)) - 1;
    const col = ABCToNumber(address.slice(0, split));
    const line = (cellData[row] ??= {});
    line[col] = toCell(cell);
  }
  return {
    id: sheet.id,
    name: sheet.name,
    defaultStyle: {
      ff: family,
      ...(!readOnly(sheet) || readOnlyFill === undefined ? {} : { bg: { rgb: readOnlyFill } }),
    },
    rowCount: SHEET_ROWS,
    columnCount: SHEET_COLUMNS,
    defaultColumnWidth: 120,
    defaultRowHeight: 28,
    ...sheetSizes(sheet.sizes),
    cellData,
  };
}

function emphasis(s: IStyleData, cell: WorkbookCell) {
  if (s.bl === YES) {
    cell.bold = true;
  }
  if (s.it === YES) {
    cell.italic = true;
  }
  if (s.ul?.s === YES) {
    cell.underline = true;
  }
  if (s.st?.s === YES) {
    cell.strike = true;
  }
  if (s.fs !== undefined) {
    cell.size = s.fs;
  }
}

function colors(s: IStyleData, cell: WorkbookCell) {
  if (typeof s.cl?.rgb === "string") {
    cell.color = new ColorKit(s.cl.rgb).toHexString();
  }
  if (typeof s.bg?.rgb === "string") {
    cell.fill = new ColorKit(s.bg.rgb).toHexString();
  }
}

function fromStyle(s: IStyleData): WorkbookCell {
  const cell: WorkbookCell = {};
  emphasis(s, cell);
  colors(s, cell);
  if (s.n?.pattern !== undefined) {
    cell.format = s.n.pattern;
  }
  const wrap = (["wrap", "clip", "overflow"] as const).find((key) => wrapping[key] === s.tb);
  if (wrap !== undefined) {
    cell.wrap = wrap;
  }
  if (s.ht === horizontal.left) {
    cell.align = "left";
  }
  if (s.ht === horizontal.center) {
    cell.align = "center";
  }
  if (s.ht === horizontal.right) {
    cell.align = "right";
  }
  if (s.vt === vertical.top) {
    cell.vertical = "top";
  }
  if (s.vt === vertical.middle) {
    cell.vertical = "middle";
  }
  if (s.vt === vertical.bottom) {
    cell.vertical = "bottom";
  }
  return cell;
}

function content(data: ICellData, resolve: () => string): WorkbookCell {
  if (typeof data.f === "string" && data.f !== "") {
    return { formula: data.f };
  }
  if (typeof data.si === "string" && data.si !== "") {
    return { formula: resolve() };
  }
  if (data.p?.body) {
    return { text: data.p.body.dataStream.replace(/\r\n$/, "") };
  }
  return literal(data);
}

function literal(data: ICellData): WorkbookCell {
  if (data.v === null || data.v === undefined) {
    return {};
  }
  if (data.t === CellValueType.BOOLEAN) {
    return { value: Boolean(Number(data.v)) };
  }
  return typeof data.v === "string" ? { text: data.v } : { value: data.v };
}

function readCell(
  data: ICellData,
  styles: IWorkbookData["styles"],
  resolve: () => string,
): WorkbookCell {
  const s = typeof data.s === "string" ? styles[data.s] : data.s;
  return { ...content(data, resolve), ...fromStyle(s ?? {}) };
}

type Snapshot = Pick<WorkbookSheet, "id" | "name"> &
  Partial<Pick<IWorksheetData, "cellData" | "rowData" | "columnData">>;

function readHeights(data: IWorksheetData["rowData"]) {
  const rows: Record<string, number> = {};
  for (const index of Object.keys(data)) {
    const row = data[Number(index)];
    if (row?.h !== undefined && row.ia !== YES) {
      rows[String(Number(index) + 1)] = row.h;
    }
  }
  return rows;
}

function readSizes(sheet: Snapshot) {
  const rows = readHeights(sheet.rowData ?? {});
  const columns: Record<string, number> = {};
  for (const index of Object.keys(sheet.columnData ?? {})) {
    const column = sheet.columnData?.[Number(index)];
    if (column?.w !== undefined) {
      columns[numberToABC(Number(index))] = column.w;
    }
  }
  return Object.keys(rows).length + Object.keys(columns).length === 0
    ? {}
    : { sizes: { rows, columns } };
}

export function readSheet(
  sheet: Snapshot,
  styles: IWorkbookData["styles"],
  resolve: (address: string) => string,
): WorkbookSheet {
  const cells: WorkbookSheet["cells"] = {};
  const grid = sheet.cellData ?? {};
  for (const row of Object.keys(grid)) {
    const line = grid[Number(row)];
    for (const col of Object.keys(line ?? {})) {
      const data = line?.[Number(col)];
      if (!data) {
        continue;
      }
      const address = numberToABC(Number(col)) + String(Number(row) + 1);
      const cell = readCell(data, styles, () => resolve(address));
      if (Object.keys(cell).length > 0) {
        cells[address] = cell;
      }
    }
  }
  return { id: sheet.id, name: sheet.name, kind: "sheet", cells, ...readSizes(sheet) };
}
