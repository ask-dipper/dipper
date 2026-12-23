// Inspect authored cells at the revision being approved. Only the resulting
// counts go into the question, never the previous contents of those cells.
import type { Workbook, WorkbookCell, WorkbookOp } from "@dipper/core/browser";

type Cells = Record<string, WorkbookCell | null>;
type Writes = Extract<WorkbookOp, { op: "setCells" }>;

function content(cell: WorkbookCell | null | undefined) {
  if (cell?.formula !== undefined) {
    return { formula: cell.formula };
  }
  return cell?.text ?? cell?.value;
}

function impact(before: WorkbookCell | undefined, next: WorkbookCell | null) {
  const old = content(before);
  const value = content(next);
  if (value === undefined) {
    return old === undefined ? "format" : "clear";
  }
  if (old === undefined) {
    return "fill";
  }
  if (old === value || (next?.formula !== undefined && next.formula === before?.formula)) {
    return "format";
  }
  return "replace";
}

function count(verb: string, n: number) {
  return n ? [`${verb} ${String(n)}${n === 1 ? " cell" : " cells"}`] : [];
}

function join(parts: string[]) {
  return new Intl.ListFormat("en", { type: "conjunction" }).format(parts);
}

function totals() {
  return { write: 0, fill: 0, replace: 0, clear: 0, format: 0 };
}
function tally(counts: ReturnType<typeof totals>, writes: Cells, previous: Cells | undefined) {
  for (const [address, cell] of Object.entries(writes)) {
    if (previous === undefined) {
      if (content(cell) === undefined) {
        counts.clear++;
      } else {
        counts.write++;
      }
    } else {
      counts[impact(previous[address] ?? undefined, cell)]++;
    }
  }
}

function describe(name: string, counts: ReturnType<typeof totals>) {
  const parts = Object.entries(counts).flatMap(([verb, n]) => count(verb, n));
  const action = join(parts);
  const sentence = `${action.charAt(0).toUpperCase() + action.slice(1)} on ${name}.`;
  return counts.write ? `${sentence} This may replace existing content.` : sentence;
}

function editsByTab(ops: readonly WorkbookOp[]) {
  const writes = new Map<string, Cells>();
  for (const op of ops) {
    if (op.op !== "setCells") {
      continue;
    }
    const cells = writes.get(op.sheetId) ?? {};
    Object.assign(cells, op.cells);
    writes.set(op.sheetId, cells);
  }
  return writes;
}

function baseline(book: Workbook | undefined, ops: readonly WorkbookOp[], id: string) {
  // A structural edit can change what an address means. Don't claim an
  // overwrite count if the original coordinates no longer identify it.
  if (ops.some((op) => op.sheetId === id && "axis" in op)) {
    return undefined;
  }
  if (ops.some((op) => op.sheetId === id && (op.op === "addSheet" || op.op === "importCsv"))) {
    return {};
  }
  return book?.sheets.find((s) => s.id === id)?.cells;
}

export function cellSummary(
  ops: readonly WorkbookOp[],
  names: ReadonlyMap<string, string>,
  book?: Workbook,
): string[] {
  const edits = editsByTab(ops);
  const all = totals();
  const lines: string[] = [];
  for (const [id, cells] of edits) {
    const counts = edits.size > 2 ? all : totals();
    tally(counts, cells, baseline(book, ops, id));
    if (edits.size <= 2) {
      lines.push(describe(names.get(id) ?? id, counts));
    }
  }
  if (edits.size > 2) {
    const first = [...edits.keys()].slice(0, 2).map((id) => names.get(id) ?? id);
    const rest = edits.size - 2;
    lines.push(
      describe(join([...first, `${String(rest)} other ${rest === 1 ? "tab" : "tabs"}`]), all),
    );
  }
  return lines;
}

export function compactEdit(ops: readonly WorkbookOp[], purpose: unknown): boolean {
  if (typeof purpose === "string" || ops.length > 5) {
    return true;
  }
  const writes = ops.filter((op): op is Writes => op.op === "setCells");
  return (
    writes.reduce((total, op) => total + Object.keys(op.cells).length, 0) > 4 ||
    writes.some((op) => JSON.stringify(op.cells).length > 160)
  );
}
