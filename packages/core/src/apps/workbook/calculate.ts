import { createHash } from "node:crypto";
import type { Workbook, WorkbookSheet, WorkbookImpact } from "@dipper/contracts";
import Type, { type Static } from "typebox";
import { Value } from "typebox/value";
import type { Context } from "../../command.ts";
import { CommandError } from "../../errors.ts";
import { createGate } from "../../gate.ts";
import { changesByItself, hasFormulas } from "./formula-cells.ts";
import { rememberedResults } from "./remembered.ts";
import { readyWorkers } from "./worker.ts";

const Reference = Type.Object({
  sheetId: Type.String(),
  firstRow: Type.Integer(),
  lastRow: Type.Integer(),
  firstColumn: Type.Integer(),
  lastColumn: Type.Integer(),
});
export type Reference = Static<typeof Reference>;

const Output = Type.Object({
  values: Type.Record(
    Type.String(),
    Type.Record(
      Type.String(),
      Type.Union([Type.Number(), Type.String(), Type.Boolean(), Type.Null()]),
    ),
  ),
  errors: Type.Array(Type.String()),
  dependencies: Type.Array(
    Type.Object({ sheetId: Type.String(), address: Type.String(), sources: Type.Array(Reference) }),
  ),
});
export type Calculated = Static<typeof Output>;

function resultOf(data: unknown): Calculated {
  if (Value.Check(Output, data)) {
    return data;
  }
  if (Value.Check(Type.Object({ problem: Type.String() }), data)) {
    throw new CommandError("invalid_input", data.problem);
  }
  throw new CommandError("upstream", "The spreadsheet returned an unreadable result.");
}

/** Whom a calculation runs for, so it takes its turn among theirs and stops when they do. */
export type Reader = Pick<Context, "person" | "signal">;

/**
 * How many workbooks calculate at once, each in a worker of up to 416 MB. A calculation takes its
 * place last and waits for nothing else while it holds it.
 */
const calculations = createGate({
  name: "workbook calculations",
  slots: 2,
  perOwner: 1,
  waitingPerOwner: 8,
  waiting: 64,
  waitMs: 60_000,
});

const workers = readyWorkers(new URL("./calculate-worker.ts", import.meta.url));

const remembered = rememberedResults<Calculated>({ results: 64, size: 16 * 1024 ** 2 });

/**
 * All that a result comes from. The book holds the warehouse and linked cells this person may see,
 * so nobody gets a result from cells they can't. The year is here because the engine reads a date
 * without one, such as "5-Jul", as this year's, and takes the year from UTC.
 */
function keyOf(book: Workbook): string {
  const source = [new Date().getUTCFullYear(), { ...book, revision: 1 }];
  return createHash("sha256").update(JSON.stringify(source)).digest("hex");
}

export async function calculate(book: Workbook, { person, signal }: Reader): Promise<Calculated> {
  if (!hasFormulas(book)) {
    return { values: {}, errors: [], dependencies: [] };
  }
  const turn = async (run: () => Promise<Calculated>) =>
    calculations.run(person.email, signal, run);
  const compute = async (stop: AbortSignal | undefined) =>
    workers.run({ data: book, parse: resultOf, signal: stop });
  if (changesByItself(book)) {
    return turn(async () => compute(signal));
  }
  return remembered(keyOf(book), signal, { turn, compute });
}

export function valueAt(
  calculated: Calculated,
  sheet: WorkbookSheet | undefined,
  at: string,
): string | number | boolean | null {
  if (!sheet) {
    return null;
  }
  const cell = sheet.cells[at];
  if (!cell) {
    return null;
  }
  if (cell.formula !== undefined) {
    return calculated.values[sheet.id]?.[at] ?? null;
  }
  return cell.text ?? cell.value ?? null;
}

function cellKeys(sheet: WorkbookSheet | undefined) {
  return Object.keys(sheet?.cells ?? {});
}

function sheetLabel(first: WorkbookSheet | undefined, last: WorkbookSheet | undefined, id: string) {
  return last?.name ?? first?.name ?? id;
}
function expressions(
  first: WorkbookSheet | undefined,
  last: WorkbookSheet | undefined,
  address: string,
) {
  const previousFormula = first?.cells[address]?.formula;
  const formula = last?.cells[address]?.formula;
  return {
    ...(formula === undefined ? {} : { formula }),
    ...(previousFormula === undefined || previousFormula === formula ? {} : { previousFormula }),
  };
}

/** Only authored inputs and changed results, in tab order. Never commit a calculated value. */
export function impactOf(
  before: Workbook,
  after: Workbook,
  previous: Calculated,
  next: Calculated,
): WorkbookImpact {
  const changes: WorkbookImpact["changes"] = [];
  const ids = new Set([...before.sheets, ...after.sheets].map((sheet) => sheet.id));
  for (const id of ids) {
    const first = before.sheets.find((sheet) => sheet.id === id);
    const last = after.sheets.find((sheet) => sheet.id === id);
    const sheet = sheetLabel(first, last, id);
    const keys = new Set([...cellKeys(first), ...cellKeys(last)]);
    for (const address of keys) {
      const from = valueAt(previous, first, address);
      const to = valueAt(next, last, address);
      const expression = expressions(first, last, address);
      if (from !== to || first?.cells[address]?.formula !== expression.formula) {
        changes.push({ sheet, address, before: from, after: to, ...expression });
      }
    }
  }
  return { total: changes.length, changes: changes.slice(0, 60) };
}
