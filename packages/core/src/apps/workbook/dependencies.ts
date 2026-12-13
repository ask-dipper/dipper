import {
  position,
  rectangle,
  type Workbook,
  type NamedRange,
  type WorkbookSheet,
  type WorkbookCell,
  type OutputInfo,
  type WorkbookReview,
} from "@dipper/contracts";
import { Value } from "typebox/value";
import { CommandError } from "../../errors.ts";
import { calculate, impactOf, type Calculated, type Reference } from "./calculate.ts";

export interface Evaluated {
  readonly book: Workbook;
  readonly result: Calculated;
}

export async function evaluate(book: Workbook): Promise<Evaluated> {
  return { book, result: await calculate(book) };
}

function point(sheetId: string, address: string): Reference {
  const { row, column } = position(address);
  return { sheetId, firstRow: row, lastRow: row, firstColumn: column, lastColumn: column };
}

function bounds(named: NamedRange): Reference {
  const box = rectangle(named.range);
  if (!box) {
    throw new CommandError("invalid_input", "Choose a rectangular range.");
  }
  return {
    sheetId: named.sheetId,
    firstRow: box.start.row,
    lastRow: box.end.row,
    firstColumn: box.start.column,
    lastColumn: box.end.column,
  };
}

function overlaps(a: Reference, b: Reference) {
  return (
    a.sheetId === b.sheetId &&
    a.firstRow <= b.lastRow &&
    b.firstRow <= a.lastRow &&
    a.firstColumn <= b.lastColumn &&
    b.firstColumn <= a.lastColumn
  );
}

export function sameContent(a: WorkbookCell | undefined, b: WorkbookCell | undefined): boolean {
  return a?.value === b?.value && a?.text === b?.text && a?.formula === b?.formula;
}

function changesIn(before: WorkbookSheet | undefined, after: WorkbookSheet | undefined) {
  const id = before?.id ?? after?.id ?? "";
  if (!before || !after || before.name !== after.name || before.kind !== after.kind) {
    return [{ sheetId: id, firstRow: 0, lastRow: 999, firstColumn: 0, lastColumn: 51 }];
  }
  const addresses = new Set([...Object.keys(before.cells), ...Object.keys(after.cells)]);
  return [...addresses]
    .filter((a) => !sameContent(before.cells[a], after.cells[a]))
    .map((a) => point(id, a));
}

function edits(first: Workbook, last: Workbook) {
  const ids = new Set([...first.sheets, ...last.sheets].map((s) => s.id));
  const find = (book: Workbook, id: string) => book.sheets.find((s) => s.id === id);
  return [...ids].flatMap((id) => changesIn(find(first, id), find(last, id)));
}

function refers(formula: string, name: string) {
  // Names are validated identifiers. Ignore quoted data, including escaped double quotes.
  const tokens = formula.replaceAll(/"(?:[^"]|"")*"/g, "").match(/[a-z_][a-z_0-9]*/gi);
  return tokens?.some((token) => token.toLowerCase() === name.toLowerCase()) === true;
}

function changedNames(first: Workbook, last: Workbook) {
  const both = [...(first.ranges ?? []), ...(last.ranges ?? [])];
  return both.filter(
    (item) =>
      !Value.Equal(
        first.ranges?.find((r) => r.id === item.id),
        last.ranges?.find((r) => r.id === item.id),
      ),
  );
}

function formulas({ book, result }: Evaluated) {
  const sources = new Map(result.dependencies.map((d) => [`${d.sheetId}!${d.address}`, d.sources]));
  return book.sheets.flatMap((sheet) =>
    Object.entries(sheet.cells).flatMap(([address, cell]) => {
      if (cell.formula === undefined) {
        return [];
      }
      const key = `${sheet.id}!${address}`;
      const inputs = sources.get(key);
      return [
        {
          location: point(sheet.id, address),
          name: `${sheet.name}!${address}`,
          formula: cell.formula,
          inputs: inputs ?? [],
          uncertain: inputs === undefined || /\b(?:INDIRECT|OFFSET)\s*\(/i.test(cell.formula),
        },
      ];
    }),
  );
}

/** Follow the engine's references even if a formula rounds the change away. A dynamic
 * address cannot prove independence, so treat changes upstream of it conservatively. */
function affected(snapshot: Evaluated, initial: Reference[], names: NamedRange[]) {
  const touched = [...initial];
  const pending = new Set(formulas(snapshot));
  for (const item of pending) {
    if (
      (item.uncertain && (initial.length > 0 || names.length > 0)) ||
      names.some((n) => refers(item.formula, n.name))
    ) {
      touched.push(item.location);
      pending.delete(item);
    }
  }
  for (const part of touched) {
    for (const item of pending) {
      if (item.inputs.some((source) => overlaps(source, part))) {
        pending.delete(item);
        touched.push(item.location);
      }
    }
  }
  return touched;
}

export type Links = ReadonlyMap<string, readonly string[]>;

export function outputsOf(snapshot: Evaluated, links: Links): OutputInfo[] {
  const cells = formulas(snapshot);
  return (snapshot.book.ranges ?? []).map((named) => {
    const area = bounds(named);
    const used = cells.filter(
      (cell) =>
        cell.inputs.some((source) => overlaps(source, area)) || refers(cell.formula, named.name),
    );
    return {
      ...named,
      consumers: [...used.map((cell) => cell.name), ...(links.get(named.id) ?? [])],
    };
  });
}

function checkRemoved(first: Workbook, last: Evaluated, links: Links) {
  for (const old of first.ranges ?? []) {
    const current = last.book.ranges?.find((r) => r.id === old.id);
    const used = links.has(old.id);
    if (used && (!current || !sameShape(old, current))) {
      throw new CommandError(
        "invalid_input",
        `Another app uses ${old.name}. Keep its size or remove the link in that app first.`,
      );
    }
    if (
      current?.name !== old.name &&
      formulas(last).some((cell) => refers(cell.formula, old.name))
    ) {
      throw new CommandError(
        "invalid_input",
        `A formula still uses ${old.name}. Update it before removing or renaming this range.`,
      );
    }
  }
}

function sameShape(a: NamedRange, b: NamedRange) {
  const x = bounds(a),
    y = bounds(b);
  return (
    x.lastRow - x.firstRow === y.lastRow - y.firstRow &&
    x.lastColumn - x.firstColumn === y.lastColumn - y.firstColumn
  );
}

export function assess(before: Evaluated, after: Evaluated, links: Links): WorkbookReview {
  checkRemoved(before.book, after, links);
  const changed = edits(before.book, after.book);
  const names = changedNames(before.book, after.book);
  const guarded = new Map<string, OutputInfo>();
  for (const snapshot of [before, after]) {
    const impact = affected(snapshot, changed, names);
    for (const output of outputsOf(snapshot, links)) {
      if (!output.protected && !links.has(output.id)) {
        continue;
      }
      const area = bounds(output);
      if (names.some((n) => n.id === output.id) || impact.some((r) => overlaps(r, area))) {
        guarded.set(output.id, output);
      }
    }
  }
  return {
    outputs: [...guarded.values()],
    ...impactOf(before.book, after.book, before.result, after.result),
  };
}
