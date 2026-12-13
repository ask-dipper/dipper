// Headless adapter for the #351 evaluation. No editor, license server or client credentials.
import { BooleanNumber, CellValueType, LocaleType, Univer, type ICellData } from "@univerjs/core";
import { FUniver } from "@univerjs/core/facade";
import { FormulaExecutedStateType, UniverFormulaEnginePlugin } from "@univerjs/engine-formula";
import "@univerjs/engine-formula/facade";
import { UniverSheetsPlugin } from "@univerjs/sheets";
import "@univerjs/sheets/facade";
import { UniverSheetsFormulaPlugin } from "@univerjs/sheets-formula";
import "@univerjs/sheets-formula/facade";
import type { AuthoredCell, Plan } from "./plan.ts";

function materialize(cell: AuthoredCell): ICellData {
  const s = {
    ...(cell.format === undefined ? {} : { n: { pattern: cell.format } }),
    ...(cell.bold === true ? { bl: BooleanNumber.TRUE } : {}),
  };
  if ("formula" in cell) {
    return { f: cell.formula, s };
  }
  if ("text" in cell) {
    return { v: cell.text, t: CellValueType.STRING, s };
  }
  return { v: cell.value, s };
}

function grid(cells: Record<string, AuthoredCell>) {
  const cellData: Record<number, Record<number, ICellData>> = {};
  let rowCount = 10;
  for (const [key, cell] of Object.entries(cells)) {
    const row = Number(key.slice(1));
    rowCount = Math.max(rowCount, row);
    const line = (cellData[row - 1] ??= {});
    line[key.charCodeAt(0) - 65] = materialize(cell);
  }
  return { rowCount, columnCount: 26, cellData };
}

// Applied values can arrive before the end notification carries the circular references.
async function calculate(api: FUniver, write: () => void) {
  const formula = api.getFormula();
  const done = Promise.withResolvers<FormulaExecutedStateType>();
  const subscription = formula.calculationEnd((state) => {
    done.resolve(state);
  });
  const timeout = setTimeout(() => {
    done.reject(new Error("Calculation timed out"));
  }, 15000);
  try {
    write();
    const [state] = await Promise.all([done.promise, formula.onCalculationResultApplied(15000)]);
    if (state !== FormulaExecutedStateType.SUCCESS) {
      throw new Error(`Calculation stopped (${String(state)})`);
    }
  } finally {
    clearTimeout(timeout);
    subscription.dispose();
  }
}

function create(api: FUniver, plan: Plan, value: number) {
  const [source, model] = plan.sheets;
  const book = api.createWorkbook({
    id: "operating-plan",
    name: plan.name,
    locale: LocaleType.EN_US,
    sheetOrder: [source.id, model.id],
    sheets: {
      [source.id]: { id: source.id, name: source.name, ...grid({ [source.cell]: { value } }) },
      [model.id]: { id: model.id, name: model.name, ...grid(model.cells) },
    },
  });
  const sheet = book.getSheetBySheetId(model.id);
  const actuals = book.getSheetBySheetId(source.id);
  if (!sheet || !actuals) {
    throw new Error("Missing workbook sheet");
  }
  return { book, sheet, actuals };
}

type Source = Plan["sheets"][0]["source"];
type Session = ReturnType<typeof create> & { recalculate: (write: () => void) => Promise<void> };

export async function withPlan<T>(
  plan: Plan,
  resolve: (source: Source) => number,
  visit: (session: Session) => T | Promise<T>,
): Promise<T> {
  const [source, model] = plan.sheets;
  const value = resolve(source.source);
  if (!Number.isFinite(value)) {
    throw new Error("Unavailable warehouse source");
  }
  const univer = new Univer({ locale: LocaleType.EN_US, locales: { [LocaleType.EN_US]: {} } });
  try {
    univer.registerPlugin(UniverFormulaEnginePlugin);
    univer.registerPlugin(UniverSheetsPlugin);
    univer.registerPlugin(UniverSheetsFormulaPlugin);
    const api = FUniver.newAPI(univer);
    const session = create(api, plan, value);
    const { book, actuals } = session;
    const range = plan.output.range.replaceAll(/([A-Z])([0-9]+)/g, "$$$1$$$2");
    const recalculate = async (write: () => void) => {
      await calculate(api, write);
      if (book.getCircularReferences().length > 0) {
        throw new Error("Circular reference");
      }
      const [error] = book.getAllFormulaError();
      if (error) {
        throw new Error(`Formula error ${error.errorType} in ${error.sheetName}`);
      }
    };
    await recalculate(() => {
      book.insertDefinedName(plan.output.name, `'${model.name}'!${range}`);
    });
    const permission = actuals.getWorksheetPermission();
    await permission.protect({ name: source.name });
    await permission.setReadOnly();
    return await visit({ ...session, recalculate });
  } finally {
    univer.dispose();
  }
}
