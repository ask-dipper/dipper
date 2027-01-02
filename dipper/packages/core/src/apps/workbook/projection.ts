// A draft can move a protected address. An independent change to its formatting
// still belongs to the same cell in the published sheet, even after a discard.
import { addressOf, position, type WorkbookCell, type WorkbookSheet } from "@dipper/contracts";
import { Value } from "typebox/value";
import type { SheetPositions } from "../drafts/schema.ts";
import type { PreparedOp } from "../workbook.ts";
import { sameContent } from "./dependencies.ts";
import { LineChange, lineIndex, lineLabel } from "./lines.ts";
import type { State } from "./state.ts";

export function draftPositions(
  state: State,
  ops: PreparedOp[],
): { positions?: Record<string, SheetPositions> } {
  const positions = { ...state.pending?.positions };
  for (const op of ops) {
    if (!("axis" in op)) {
      continue;
    }
    const change = new LineChange(op);
    const prior = positions[op.sheetId];
    const order = change.order(prior?.[op.axis]);
    positions[op.sheetId] = { ...prior, [op.axis]: order };
  }
  return Object.keys(positions).length ? { positions } : {};
}

function publishedAddress(map: SheetPositions | undefined, address: string) {
  if (!map) {
    return address;
  }
  const { row, column } = position(address);
  const r = map.row?.[row] ?? row;
  const c = map.column?.[column] ?? column;
  return r < 0 || c < 0 ? undefined : addressOf(r, c);
}
function restyle(original: WorkbookCell | undefined, cell: WorkbookCell | null) {
  const { value: _value, formula: _formula, text: _text, ...style } = cell ?? {};
  const result = {
    ...style,
    ...(original?.value === undefined ? {} : { value: original.value }),
    ...(original?.text === undefined ? {} : { text: original.text }),
    ...(original?.formula === undefined ? {} : { formula: original.formula }),
  };
  return Object.keys(result).length === 0 ? null : result;
}

function sheetNamesChanged(state: State) {
  const names = new Map(state.published.sheets.map((sheet) => [sheet.id, sheet.name]));
  return (
    names.size !== state.working.sheets.length ||
    state.working.sheets.some((sheet) => names.get(sheet.id) !== sheet.name)
  );
}

// A newly entered cross-sheet formula may use a name the published copy cannot yet resolve.
// Restyling an existing formula is safe because restyle retains the published expression.
function usesDraftLayout(state: State, cell: WorkbookCell | null) {
  if (cell?.formula === undefined) {
    return false;
  }
  return (
    state.pending?.positions !== undefined ||
    (cell.formula.includes("!") && sheetNamesChanged(state))
  );
}

function projectCells(
  state: State,
  op: Extract<PreparedOp, { op: "setCells" }>,
  before: WorkbookSheet["cells"],
  working: WorkbookSheet["cells"],
): PreparedOp | undefined {
  const cells: Record<string, WorkbookCell | null> = {};
  const map = state.pending?.positions?.[op.sheetId];
  for (const [address, cell] of Object.entries(op.cells)) {
    const target = publishedAddress(map, address);
    if (target === undefined) {
      return undefined;
    }
    const saved = before[target];
    const draft = working[address];
    if (sameContent(draft, cell ?? undefined)) {
      cells[target] = restyle(saved, cell);
    } else if (sameContent(saved, draft) && !usesDraftLayout(state, cell)) {
      cells[target] = cell;
    } else {
      return undefined;
    }
  }
  return { ...op, cells };
}

type Sizes = NonNullable<WorkbookSheet["sizes"]>;
function publishedLabel(map: SheetPositions, key: keyof Sizes, label: string) {
  const axis = key === "rows" ? "row" : "column";
  const index = lineIndex(axis, label);
  const target = map[axis]?.[index] ?? index;
  return target < 0 ? undefined : lineLabel(axis, target);
}

function projectAxis(
  map: SheetPositions,
  key: keyof Sizes,
  old: Record<string, number>,
  changed: Record<string, number>,
  result: Record<string, number>,
) {
  for (const label of new Set([...Object.keys(old), ...Object.keys(changed)])) {
    if (old[label] === changed[label]) {
      continue;
    }
    const live = publishedLabel(map, key, label);
    if (live === undefined) {
      return false;
    }
    const value = changed[label];
    if (value === undefined) {
      Reflect.deleteProperty(result, live);
    } else {
      result[live] = value;
    }
  }
  return true;
}
function projectSizes(
  map: SheetPositions,
  op: Extract<PreparedOp, { op: "setSizes" }>,
  before: Sizes | undefined,
  working: Sizes | undefined,
) {
  const sizes: Sizes = { columns: { ...before?.columns }, rows: { ...before?.rows } };
  const apply = (key: keyof Sizes) =>
    projectAxis(map, key, working?.[key] ?? {}, op.sizes?.[key] ?? {}, sizes[key]);
  return apply("rows") && apply("columns") ? { ...op, sizes } : undefined;
}
/** The cells an operation copies or deletes, which undoing it would write back as they are in the draft. */
function taken(op: PreparedOp, sheet: WorkbookSheet | undefined) {
  if (op.op === "duplicateSheet" || op.op === "deleteSheet") {
    return sheet;
  }
  if (op.op !== "deleteLines") {
    return undefined;
  }
  const change = new LineChange(op);
  const cells = Object.entries(sheet?.cells ?? {});
  return Object.fromEntries(cells.filter(([at]) => change.address(at) === undefined));
}
function projectSheet(
  op: PreparedOp,
  map: SheetPositions | undefined,
  before: WorkbookSheet | undefined,
  working: WorkbookSheet | undefined,
) {
  if (map && ("axis" in op || op.op === "defineRange")) {
    return undefined;
  }
  if (map && op.op === "setSizes") {
    return projectSizes(map, op, before?.sizes, working?.sizes);
  }
  if (!Value.Equal(taken(op, before), taken(op, working))) {
    return undefined;
  }
  return op;
}
export function projection(state: State, op: PreparedOp): PreparedOp | undefined {
  const before = state.published.sheets.find((s) => s.id === op.sheetId);
  const working = state.working.sheets.find((s) => s.id === op.sheetId);
  if (!before && working) {
    return undefined;
  }
  const positions = state.pending?.positions;
  if (op.op === "setCells") {
    return projectCells(state, op, before?.cells ?? {}, working?.cells ?? {});
  }
  return projectSheet(op, positions?.[op.sheetId], before, working);
}
