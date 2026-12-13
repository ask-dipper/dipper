import Type from "typebox";
import { Value } from "typebox/value";
import {
  addressOf,
  rectangle,
  SHEET_COLUMNS,
  SHEET_ROWS,
  type WorkbookOp,
  type WorkbookSheet,
  type WorkbookSelection,
} from "@dipper/core/browser";
interface Viewport {
  startRow: number;
  endRow: number;
  startColumn: number;
  endColumn: number;
}
export type Focus = Pick<WorkbookSelection, "name" | "sheetId" | "range"> & { view?: Viewport };

export type Manage = (op: WorkbookOp) => Promise<void>;
export type SheetTab = Pick<WorkbookSheet, "id" | "name"> & {
  readonly kind?: WorkbookSheet["kind"];
  readonly locked?: boolean;
};

export function readOnly(sheet: WorkbookSheet): boolean {
  return sheet.kind !== "sheet" || sheet.locked === true;
}

export function copyName(tabs: readonly SheetTab[], name: string): string {
  const used = new Set(tabs.map((tab) => tab.name.toLowerCase()));
  let n = 1;
  for (;;) {
    const suffix = n === 1 ? " copy" : ` copy ${String(n)}`;
    const next = name.slice(0, 31 - suffix.length) + suffix;
    if (!used.has(next.toLowerCase())) {
      return next;
    }
    n += 1;
  }
}

export type Move = Extract<WorkbookOp, { op: "moveLines" }>;
export type Axis = "row" | "column";
export interface LineTarget {
  readonly sheetId: string;
  readonly name: string;
  readonly axis: Axis;
  readonly start: number;
  readonly count: number;
  readonly x: number;
  readonly y: number;
}
export function limit(axis: Axis): number {
  return axis === "row" ? SHEET_ROWS : SHEET_COLUMNS;
}

export function lineLabel(axis: Axis, n: number): string {
  return axis === "row" ? String(n) : addressOf(0, n - 1).slice(0, -1);
}
export function lineRange(axis: Axis, start: number, count: number): string {
  const last = start + count - 1;
  const first = axis === "row" ? addressOf(start - 1, 0) : addressOf(0, start - 1);
  const end =
    axis === "row" ? addressOf(last - 1, SHEET_COLUMNS - 1) : addressOf(SHEET_ROWS - 1, last - 1);
  return `${first}:${end}`;
}

// A right click inside an already selected set of full rows or columns keeps
// that set. A different header always targets only the line that was clicked.
export function lineSelection(
  focus: Focus,
  axis: Axis,
  index: number,
): Pick<LineTarget, "start" | "count"> {
  const box = rectangle(focus.range);
  const other = axis === "row" ? "column" : "row";
  if (
    box &&
    box.start[other] === 0 &&
    box.end[other] === limit(other) - 1 &&
    box.start[axis] <= index &&
    box.end[axis] >= index
  ) {
    return { start: box.start[axis] + 1, count: box.end[axis] - box.start[axis] + 1 };
  }
  return { start: index + 1, count: 1 };
}

export function selectedLines(focus: Focus | undefined): Omit<LineTarget, "x" | "y"> | undefined {
  if (!focus) {
    return undefined;
  }
  const box = rectangle(focus.range);
  if (!box) {
    return undefined;
  }
  const rows = box.start.column === 0 && box.end.column === SHEET_COLUMNS - 1;
  const columns = box.start.row === 0 && box.end.row === SHEET_ROWS - 1;
  if (rows === columns) {
    return undefined;
  }
  const axis = rows ? "row" : "column";
  return {
    sheetId: focus.sheetId,
    name: focus.name,
    axis,
    ...lineSelection(focus, axis, box.start[axis]),
  };
}

export function nextFocus(
  tabs: readonly SheetTab[],
  op: WorkbookOp,
  focus: Focus | undefined,
): Focus | undefined {
  if (op.op === "duplicateSheet") {
    return { sheetId: op.id, name: op.name, range: "A1" };
  }
  if ("axis" in op) {
    return lineFocus(tabs, op, focus);
  }
  if (op.sheetId !== focus?.sheetId) {
    return focus;
  }
  if (op.op === "renameSheet") {
    return { ...focus, name: op.name };
  }
  if (op.op === "deleteSheet") {
    const i = tabs.findIndex((t) => t.id === op.sheetId);
    const next = tabs[i + 1] ?? tabs[i - 1];
    return next ? { sheetId: next.id, name: next.name, range: "A1" } : undefined;
  }
  return focus;
}

// Keep the perpendicular axis in place, even when a whole row starts in A
// and the user is working on a column far to the right.
function reveal(view: Viewport, axis: Axis, target: number): Viewport {
  const start = axis === "row" ? "startRow" : "startColumn";
  const end = axis === "row" ? "endRow" : "endColumn";
  const span = view[end] - view[start];
  if (target >= view[start] && target < view[end]) {
    return view;
  }
  const first = Math.max(0, target - (target < view[start] ? 0 : Math.max(0, span - 1)));
  return { ...view, [start]: first, [end]: Math.min(limit(axis) - 1, first + span) };
}

function lineFocus(
  tabs: readonly SheetTab[],
  op: Extract<WorkbookOp, { axis: string }>,
  focus: Focus | undefined,
): Focus {
  const view = focus?.sheetId === op.sheetId ? focus.view : undefined;
  const start = op.op === "moveLines" ? op.to : op.start;
  const name = tabs.find((t) => t.id === op.sheetId)?.name ?? op.sheetId;
  return {
    sheetId: op.sheetId,
    name,
    range: lineRange(op.axis, start, op.op === "deleteLines" ? 1 : op.count),
    ...(view ? { view: reveal(view, op.axis, start - 1) } : {}),
  };
}

const gridRange = Type.Object({
  startRow: Type.Integer({ minimum: 0 }),
  endRow: Type.Integer({ minimum: 0 }),
  startColumn: Type.Integer({ minimum: 0 }),
  endColumn: Type.Integer({ minimum: 0 }),
});
const headerMove = Type.Object({ fromRange: gridRange, toRange: gridRange });

// Univer drops on a grid boundary before removal. Dipper takes the first
// position of the moved block after removal, starting at one.
export function dragLines(sheetId: string, axis: Axis, params: unknown): Move | undefined {
  if (!Value.Check(headerMove, params)) {
    return undefined;
  }
  const { fromRange, toRange } = params;
  const first = axis === "row" ? "startRow" : "startColumn";
  const last = axis === "row" ? "endRow" : "endColumn";
  const from = fromRange[first];
  const end = fromRange[last];
  const boundary = toRange[first];
  if (
    end < from ||
    end >= limit(axis) ||
    boundary > limit(axis) ||
    (boundary >= from && boundary <= end + 1)
  ) {
    return undefined;
  }
  const count = end - from + 1;
  const to = boundary + 1 - (boundary > from ? count : 0);
  return { op: "moveLines", sheetId, axis, start: from + 1, count, to };
}
