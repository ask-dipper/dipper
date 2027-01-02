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
import { overlaps, traceWorkbook } from "./trace.ts";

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

/** Only a check of a named range needs the formula's identifiers. Ignore quoted data and tab
 * names, including escaped quotes. Names are case-insensitive. */
function namedReferences(formula: string) {
  let names: Set<string> | undefined;
  return (name: string) => {
    if (names === undefined) {
      const tokens = formula
        .replaceAll(/"(?:[^"]|"")*"|'(?:[^']|'')*'/g, "")
        .match(/[a-z_][a-z_0-9]*/gi);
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
  const found = new Map(result.dependencies.map((d) => [`${d.sheetId}!${d.address}`, d]));
  return book.sheets.flatMap((sheet) =>
    Object.entries(sheet.cells).flatMap(([address, cell]) => {
      if (cell.formula === undefined) {
        return [];
      }
      const dependency = found.get(`${sheet.id}!${address}`);
      const inputs = dependency?.sources ?? [];
      const spill = dependency?.spill;
      return [
        {
          location: spill ?? point(sheet.id, address),
          name: `${sheet.name}!${address}`,
          refers: namedReferences(cell.formula),
          inputs,
          // Content in a cell the formula fills stops it from filling any.
          reads: spill ? [...inputs, spill] : inputs,
          uncertain: dependency === undefined || /\b(?:INDIRECT|OFFSET)\s*\(/i.test(cell.formula),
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
  if (initial.length === 0 && names.length === 0) {
    return new Set<Reference>();
  }
  // Most edits change one cell. Check that first change while seeding the walk:
  // when nothing else is reached, there's no need to build a reverse index.
  const first = initial[0];
  const touched = new Set(initial);
  const pending: Formulas = [];
  for (const item of cells) {
    if (
      item.uncertain ||
      names.some((n) => item.refers(n.name)) ||
      (first !== undefined && item.reads.some((input) => overlaps(first, input)))
    ) {
      touched.add(item.location);
    } else {
      pending.push(item);
    }
  }
  if (touched.size > (first === undefined ? 0 : 1)) {
    traceWorkbook(touched, pending);
  }
  return touched;
}

function touches(reached: Set<Reference>, area: Reference) {
  for (const change of reached) {
    if (overlaps(change, area)) {
      return true;
    }
  }
  return false;
}

/** Follow the same formula graph for a warehouse refresh even if a change currently
 * rounds away. Report cell locations and named ranges only. */
export function referencesTo(snapshot: Evaluated, source: string, locations: string[]): string[] {
  const changes = locations.map((address) => ({ ...point(source, address), address }));
  const cells = formulas(snapshot);
  const reached = affected(cells, changes, []);
  const unreported = new Set(changes);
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
    if (touches(reached, area)) {
      found.add(item.name);
      report(area);
    }
  }
  return [...found];
}

/** Save needs only the guarded names. Describe consumers when showing a workbook or its review. */
function analysis(snapshot: Evaluated) {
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
          consumers: used.map((cell) => cell.name),
        };
      }
      return info;
    }
    return { range, area, describe };
  });
  return { cells, outputs };
}

export function outputsOf(snapshot: Evaluated): OutputInfo[] {
  return analysis(snapshot).outputs.map((output) => output.describe());
}

function checkRemoved(first: Workbook, last: Workbook, cells: Formulas) {
  for (const old of first.ranges ?? []) {
    const current = last.ranges?.find((r) => r.id === old.id);
    if (current?.name !== old.name && cells.some((cell) => cell.refers(old.name))) {
      throw new CommandError(
        "invalid_input",
        `A formula still uses ${old.name}. Update it before removing or renaming this range.`,
      );
    }
  }
}

interface Assessment {
  readonly names: string[];
  readonly impact: () => WorkbookImpact;
  readonly details: () => { review: WorkbookReview; outputs: OutputInfo[] };
}

/** Check both versions even for a quick save. Only build the report the caller needs. */
export function assess(before: Evaluated, after: Evaluated): Assessment {
  const current = analysis(after);
  checkRemoved(before.book, after.book, current.cells);
  const changed = edits(before.book, after.book);
  const names = changedNames(before.book, after.book);
  const guarded = new Map<string, (typeof current.outputs)[number]>();
  for (const { cells, outputs } of [analysis(before), current]) {
    const protectedOutputs = outputs.filter(({ range }) => range.protected);
    if (protectedOutputs.length === 0) {
      continue;
    }
    const reached = affected(cells, changed, names);
    for (const output of protectedOutputs) {
      const { range, area } = output;
      if (names.some((n) => n.id === range.id) || touches(reached, area)) {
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
