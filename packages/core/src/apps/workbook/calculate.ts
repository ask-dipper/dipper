import { Worker } from "node:worker_threads";
import type { Workbook, WorkbookSheet, WorkbookImpact } from "@dipper/contracts";
import Type, { type Static } from "typebox";
import { Value } from "typebox/value";
import { CommandError } from "../../errors.ts";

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

export async function calculate(book: Workbook): Promise<Calculated> {
  if (
    !book.sheets.some((sheet) =>
      Object.values(sheet.cells).some((cell) => cell.formula !== undefined),
    )
  ) {
    return { values: {}, errors: [], dependencies: [] };
  }
  const child = new Worker(new URL("./calculate-worker.ts", import.meta.url), {
    workerData: book,
    execArgv: [],
    env: {},
    resourceLimits: { maxOldGenerationSizeMb: 384, maxYoungGenerationSizeMb: 32 },
  });
  const done = Promise.withResolvers<unknown>();
  const fail = () => {
    done.reject(
      new CommandError(
        "upstream",
        "Couldn’t calculate this workbook. Check the formulas or simplify the calculation.",
      ),
    );
  };
  const timeout = setTimeout(fail, 15000);
  try {
    child.once("message", done.resolve);
    child.once("error", fail);
    child.once("exit", fail);
    return resultOf(await done.promise);
  } finally {
    clearTimeout(timeout);
    await child.terminate();
  }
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
