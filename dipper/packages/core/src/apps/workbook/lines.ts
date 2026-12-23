import {
  addressOf,
  position,
  rectangle,
  SHEET_COLUMNS,
  SHEET_ROWS,
  type Workbook,
  type WorkbookCell,
  type WorkbookOp,
  type WorkbookSheet,
} from "@dipper/contracts";
import { CommandError } from "../../errors.ts";

export type LineOp = Extract<WorkbookOp, { axis: "row" | "column" }>;

/** The zero-based index of a row or column label, such as 0 for "1" and "A". */
export function lineIndex(axis: LineOp["axis"], label: string): number {
  return axis === "row" ? Number(label) - 1 : position(`${label}1`).column;
}

export function lineLabel(axis: LineOp["axis"], index: number): string {
  return axis === "row" ? String(index + 1) : addressOf(0, index).slice(0, -1);
}

// Commands are one-based. The same zero-based transformation moves authored
// cells, manual sizes, formula references and named ranges.
export class LineChange {
  readonly op: LineOp;
  readonly axis: LineOp["axis"];
  private readonly limit: number;
  private readonly first: number;
  private readonly past: number;
  private readonly target: number;

  constructor(op: LineOp) {
    this.op = op;
    this.axis = op.axis;
    this.first = op.start - 1;
    this.past = this.first + op.count;
    this.target = op.op === "moveLines" ? op.to - 1 : this.first;
    this.limit = op.axis === "row" ? SHEET_ROWS : SHEET_COLUMNS;
    if (this.past > this.limit || this.target + op.count > this.limit) {
      throw new CommandError(
        "invalid_input",
        "Keep the entire selection within the sheet, from A1 to AZ1000.",
      );
    }
  }

  private moved(index: number): number {
    if (index >= this.first && index < this.past) {
      return this.target + (index - this.first);
    }
    if (index >= this.target && index < this.first) {
      return index + this.op.count;
    }
    if (index >= this.past && index < this.target + this.op.count) {
      return index - this.op.count;
    }
    return index;
  }

  private destination(index: number, source: string): number | undefined {
    if (this.op.op === "moveLines") {
      return this.moved(index);
    }
    if (index < this.first) {
      return index;
    }
    if (this.op.op === "deleteLines") {
      return index < this.past ? undefined : index - this.op.count;
    }
    if (index + this.op.count >= this.limit) {
      throw new CommandError(
        "invalid_input",
        `Inserting here would push ${source} past the edge of the sheet. Make room first.`,
      );
    }
    return index + this.op.count;
  }

  // A range must still be a rectangle. The index mapping is a translation on
  // each side of a cut, so only the endpoints and neighbours of cuts can be extrema.
  interval(start: number, end: number, source: string): [number, number] {
    if (Number.isNaN(start) && Number.isNaN(end)) {
      return [start, end];
    }
    if (!Number.isInteger(start) || !Number.isInteger(end) || start > end || end >= this.limit) {
      throw new CommandError(
        "invalid_input",
        `Check the reference in ${source}. Use cells within A1:AZ1000.`,
      );
    }
    const left = this.destination(start, source);
    const right = this.destination(end, source);
    if (left === undefined || right === undefined) {
      throw new CommandError(
        "invalid_input",
        `This would delete a reference used by ${source}. Update it first.`,
      );
    }
    if (this.op.op !== "moveLines") {
      return [left, right];
    }
    return this.movedInterval(start, end, left, right, source);
  }
  private movedInterval(
    start: number,
    end: number,
    left: number,
    right: number,
    source: string,
  ): [number, number] {
    const cuts = [this.first, this.past, this.target, this.target + this.op.count];
    const points = cuts
      .flatMap((cut) => [cut - 1, cut])
      .filter((index) => index >= start && index <= end)
      .map((index) => this.moved(index));
    const min = Math.min(left, right, ...points);
    const max = Math.max(left, right, ...points);
    if (max - min !== end - start) {
      throw new CommandError(
        "invalid_input",
        `This would split the range used by ${source}. Move the entire range together.`,
      );
    }
    return [min, max];
  }

  order(previous: readonly number[] | undefined): number[] {
    const next = Array.from({ length: this.limit }, () => -1);
    for (let index = 0; index < this.limit; index++) {
      if (this.op.op === "insertLines" && index >= this.limit - this.op.count) {
        break;
      }
      const to = this.destination(index, String(index + 1));
      if (to !== undefined) {
        next[to] = previous?.[index] ?? index;
      }
    }
    return next;
  }
  address(address: string): string | undefined {
    const cell = position(address);
    const index = this.destination(cell[this.axis], address);
    if (index === undefined) {
      return undefined;
    }
    cell[this.axis] = index;
    return addressOf(cell.row, cell.column);
  }

  sizes(sizes: NonNullable<WorkbookSheet["sizes"]>): NonNullable<WorkbookSheet["sizes"]> {
    const key = this.axis === "row" ? "rows" : "columns";
    const changed: Record<string, number> = {};
    for (const [label, size] of Object.entries(sizes[key])) {
      const next = this.destination(lineIndex(this.axis, label), `${this.axis} ${label}`);
      if (next !== undefined) {
        changed[lineLabel(this.axis, next)] = size;
      }
    }
    return { ...sizes, [key]: changed };
  }

  inverse(): LineOp {
    const { op } = this;
    if (op.op === "moveLines") {
      return { ...op, start: op.to, to: op.start };
    }
    return { ...op, op: op.op === "insertLines" ? "deleteLines" : "insertLines" };
  }
}

function moveNames(book: Workbook, sheet: WorkbookSheet, change: LineChange) {
  for (const named of book.ranges ?? []) {
    if (named.sheetId !== sheet.id) {
      continue;
    }
    const box = rectangle(named.range);
    if (!box) {
      throw new CommandError("invalid_input", `Check the range ${named.name}.`);
    }
    const { start, end } = box;
    const { axis } = change;
    [start[axis], end[axis]] = change.interval(start[axis], end[axis], named.name);
    const first = addressOf(start.row, start.column);
    const last = addressOf(end.row, end.column);
    named.range = first === last ? first : `${first}:${last}`;
  }
}

export function moveCells(book: Workbook, sheet: WorkbookSheet, change: LineChange): WorkbookOp[] {
  moveNames(book, sheet, change);
  const cells: Record<string, WorkbookCell> = {};
  const deleted: Record<string, WorkbookCell> = {};
  for (const [address, cell] of Object.entries(sheet.cells)) {
    const next = change.address(address);
    if (next === undefined) {
      deleted[address] = cell;
    } else {
      cells[next] = cell;
    }
  }
  sheet.cells = cells;
  const undo: WorkbookOp[] = [change.inverse()];
  const sheetId = sheet.id;
  if (Object.keys(deleted).length) {
    undo.push({ op: "setCells", sheetId, cells: deleted });
  }
  if (sheet.sizes) {
    if (change.op.op === "deleteLines") {
      undo.push({ op: "setSizes", sheetId, sizes: sheet.sizes });
    }
    sheet.sizes = change.sizes(sheet.sizes);
  }
  return undo;
}
