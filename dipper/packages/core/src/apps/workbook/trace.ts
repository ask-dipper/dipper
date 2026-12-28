// Follow the formula engine's rectangles, without expanding ranges into individual cells.
import { SHEET_COLUMNS, SHEET_ROWS } from "@dipper/contracts";
import type { Reference } from "./calculate.ts";

export function overlaps(a: Reference, b: Reference): boolean {
  return (
    a.sheetId === b.sheetId &&
    a.firstRow <= b.lastRow &&
    b.firstRow <= a.lastRow &&
    a.firstColumn <= b.lastColumn &&
    b.firstColumn <= a.lastColumn
  );
}

interface Edge {
  readonly input: Reference;
  readonly location: Reference;
}

interface Sheet {
  readonly rows: Set<Edge>[];
  readonly columns: Set<Edge>[];
}

// Use the bounds only to find candidates. The original engine coordinates,
// even reversed or open-ended, still decide the overlap.
function span(a: number, b: number, limit: number) {
  const first = Math.max(0, Math.min(a, b));
  const last = Math.min(limit - 1, Math.max(a, b));
  return { first, last, length: last - first + 1 };
}

// A column can hold 1,000 cells, a row just 52. Keep short ranges on their
// individual rows. For bigger blocks index the shorter side, never every cell.
function index({ rows, columns }: Sheet, edge: Edge) {
  const { input } = edge;
  const height = span(input.firstRow, input.lastRow, SHEET_ROWS);
  const width = span(input.firstColumn, input.lastColumn, SHEET_COLUMNS);
  const byRow = height.length <= 8 || height.length <= width.length;
  const lines = byRow ? rows : columns;
  const { first, last } = byRow ? height : width;
  for (let i = first; i <= last; i++) {
    (lines[i] ??= new Set()).add(edge);
  }
}

interface Formula {
  readonly location: Reference;
  readonly inputs: Reference[];
}

function dependents(formulas: Formula[]) {
  const sheets = new Map<string, Sheet>();
  for (const { location, inputs } of formulas) {
    for (const input of inputs) {
      let sheet = sheets.get(input.sheetId);
      if (!sheet) {
        sheet = { rows: [], columns: [] };
        sheets.set(input.sheetId, sheet);
      }
      index(sheet, { input, location });
    }
  }
  return sheets;
}

/** Each formula owns one location object. The growing set visits it once, even in a cycle. */
export function traceWorkbook(reached: Set<Reference>, formulas: Formula[]): void {
  const sheets = dependents(formulas);
  function visit(change: Reference, edges: Set<Edge> | undefined) {
    if (!edges) {
      return;
    }
    for (const edge of edges) {
      if (reached.has(edge.location) || overlaps(change, edge.input)) {
        reached.add(edge.location);
        edges.delete(edge);
      }
    }
  }
  for (const change of reached) {
    const sheet = sheets.get(change.sheetId);
    if (!sheet) {
      continue;
    }
    for (let row = change.firstRow; row <= change.lastRow; row++) {
      visit(change, sheet.rows[row]);
    }
    for (let column = change.firstColumn; column <= change.lastColumn; column++) {
      visit(change, sheet.columns[column]);
    }
  }
}
