import {
  position,
  rectangle,
  SHEET_COLUMNS,
  SHEET_ROWS,
  type Workbook,
  type NamedRange,
  type WorkbookSheet,
  type WorkbookCell,
  type OutputInfo,
  type WorkbookReview,
  type WorkbookImpact,
} from "@dipper/contracts";
import { Value } from "typebox/value";
import { CommandError } from "../../errors.ts";
import { calculate, impactOf, type Calculated, type Reader, type Reference } from "./calculate.ts";
import { traceWorkbook } from "./trace.ts";

export interface Evaluated {
  readonly book: Workbook;
  readonly result: Calculated;
}

export async function evaluate(reader: Reader, book: Workbook): Promise<Evaluated> {
  return { book, result: await calculate(book, reader) };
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
    return [
      {
        sheetId: id,
        firstRow: 0,
        lastRow: SHEET_ROWS - 1,
        firstColumn: 0,
        lastColumn: SHEET_COLUMNS - 1,
      },
    ];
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

/** Only a check of a named range needs the formula's identifiers. Ignore quoted data,
 * including escaped double quotes. Names are case-insensitive. */
function namedReferences(formula: string) {
  let names: Set<string> | undefined;
  return (name: string) => {
    if (names === undefined) {
      const tokens = formula.replaceAll(/"(?:[^"]|"")*"/g, "").match(/[a-z_][a-z_0-9]*/gi);
      names = new Set(tokens?.map((token) => token.toLowerCase()));
    }
    return names.has(name.toLowerCase());
  };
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
          refers: namedReferences(cell.formula),
          inputs: inputs ?? [],
          uncertain: inputs === undefined || /\b(?:INDIRECT|OFFSET)\s*\(/i.test(cell.formula),
        },
      ];
    }),
  );
}

/** Resolve the surviving formulas with their original sheet names still available.
 * Once a tab disappears the engine reports #REF! or resolves a replacement of the same
 * name, and neither tells us which tab the author meant. */
export async function checkTabRemoval(
  reader: Reader,
  before: Workbook,
  after: Workbook,
  removed: Set<string>,
): Promise<void> {
  if (!removed.size) {
    return;
  }
  const sheets = before.sheets.map((tab) => {
    const current = after.sheets.find((s) => s.id === tab.id);
    return removed.has(tab.id) || !current ? { ...tab, cells: {} } : current;
  });
  const snapshot = await evaluate(reader, { ...after, sheets });
  const dependent = formulas(snapshot).find(
    (cell) => cell.uncertain || cell.inputs.some((input) => removed.has(input.sheetId)),
  );
  if (dependent) {
    throw new CommandError(
      "invalid_input",
      `Check ${dependent.name} before removing its source tab. Update or clear the reference first.`,
    );
  }
}

type Formulas = ReturnType<typeof formulas>;

/** Follow the engine's references even if a formula rounds the change away. A dynamic
 * address cannot prove independence, so treat changes upstream of it conservatively. */
function affected(cells: Formulas, initial: Reference[], names: NamedRange[]) {
  const touched = [...initial];
  const pending = new Set(cells);
  for (const item of pending) {
    if (
      (item.uncertain && (initial.length > 0 || names.length > 0)) ||
      names.some((n) => item.refers(n.name))
    ) {
      touched.push(item.location);
      pending.delete(item);
    }
  }
  return follow(touched, pending);
}

function follow(touched: Reference[], pending: Set<Formulas[number]>) {
  for (const [index, part] of touched.entries()) {
    if (pending.size === 0) {
      break;
    }
    // A single pass often reaches every dependent or none. Only build a
    // reverse index when many formulas remain after several such passes.
    if (index === 8 && pending.size >= 256) {
      const reached = traceWorkbook(touched.slice(index), [...pending]);
      if (reached) {
        return touched.concat(reached);
      }
    }
    for (const item of pending) {
      if (item.inputs.some((source) => overlaps(source, part))) {
        pending.delete(item);
        touched.push(item.location);
      }
    }
  }
  return touched;
}

/** Follow the same formula graph for a warehouse refresh even if a change currently
 * rounds away. Report cell locations, named ranges and authorized consumer titles only. */
export function referencesTo(
  snapshot: Evaluated,
  source: string,
  locations: string[],
  links: Links,
): string[] {
  const changes = locations.map((address) => ({ ...point(source, address), address }));
  const cells = formulas(snapshot);
  const reaches = affected(cells, changes, []);
  const unreported = new Set(changes);
  // Every reached location outside the source belongs to one of these formulas.
  const reached = new Set(reaches);
  const used = (area: Reference) => reaches.some((cell) => overlaps(cell, area));
  const found = new Set<string>();
  const sheet = snapshot.book.sheets.find((s) => s.id === source);
  function report(area: Reference) {
    if (area.sheetId !== source || unreported.size === 0) {
      return;
    }
    // A changed cell is reported once, beside the first formula or range that reads it.
    for (const cell of unreported) {
      if (overlaps(area, cell)) {
        found.add(`${sheet?.name ?? source}!${cell.address}`);
        unreported.delete(cell);
      }
    }
  }
  for (const { location, name, inputs } of cells) {
    if (location.sheetId !== source && reached.has(location)) {
      found.add(name);
      for (const input of inputs) {
        report(input);
      }
    }
  }
  for (const item of snapshot.book.ranges ?? []) {
    const area = bounds(item);
    if (used(area)) {
      found.add(item.name);
      report(area);
      for (const consumer of links.get(item.id) ?? []) {
        found.add(consumer);
      }
    }
  }
  return [...found];
}

export type Links = ReadonlyMap<string, readonly string[]>;

/** Save needs only the guarded names. Describe consumers when showing a workbook or its review. */
function analysis(snapshot: Evaluated, links: Links) {
  const cells = formulas(snapshot);
  const outputs = (snapshot.book.ranges ?? []).map((range) => {
    const area = bounds(range);
    let info: OutputInfo | undefined;
    function describe() {
      if (info === undefined) {
        const used = cells.filter(
          (cell) => cell.inputs.some((source) => overlaps(source, area)) || cell.refers(range.name),
        );
        info = {
          ...range,
          consumers: [...used.map((cell) => cell.name), ...(links.get(range.id) ?? [])],
        };
      }
      return info;
    }
    return { range, area, describe };
  });
  return { cells, outputs };
}

export function outputsOf(snapshot: Evaluated, links: Links): OutputInfo[] {
  return analysis(snapshot, links).outputs.map((output) => output.describe());
}

function checkRemoved(first: Workbook, last: Workbook, cells: Formulas, links: Links) {
  for (const old of first.ranges ?? []) {
    const current = last.ranges?.find((r) => r.id === old.id);
    const used = links.has(old.id);
    if (used && (!current || !sameShape(old, current))) {
      throw new CommandError(
        "invalid_input",
        `Another app uses ${old.name}. Keep its size or remove the link in that app first.`,
      );
    }
    if (current?.name !== old.name && cells.some((cell) => cell.refers(old.name))) {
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

interface Assessment {
  readonly names: string[];
  readonly impact: () => WorkbookImpact;
  readonly details: () => { review: WorkbookReview; outputs: OutputInfo[] };
}

/** Check both versions even for a quick save. Only build the report the caller needs. */
export function assess(before: Evaluated, after: Evaluated, links: Links): Assessment {
  const current = analysis(after, links);
  checkRemoved(before.book, after.book, current.cells, links);
  const changed = edits(before.book, after.book);
  const names = changedNames(before.book, after.book);
  const guarded = new Map<string, (typeof current.outputs)[number]>();
  for (const { cells, outputs } of [analysis(before, links), current]) {
    const protectedOutputs = outputs.filter(({ range }) => range.protected || links.has(range.id));
    if (protectedOutputs.length === 0) {
      continue;
    }
    const reached = affected(cells, changed, names);
    for (const output of protectedOutputs) {
      const { range, area } = output;
      if (names.some((n) => n.id === range.id) || reached.some((r) => overlaps(r, area))) {
        guarded.set(range.id, output);
      }
    }
  }
  const touched = [...guarded.values()];
  const impact = () => impactOf(before.book, after.book, before.result, after.result);
  return {
    names: touched.map(({ range }) => range.name),
    impact,
    details: () => ({
      review: { outputs: touched.map((output) => output.describe()), ...impact() },
      outputs: current.outputs.map((output) => output.describe()),
    }),
  };
}
