// The engine loads only inside a disposable, memory-limited worker. No client files,
// connection settings or query credentials cross into the calculation.
import { parentPort, workerData } from "node:worker_threads";
import {
  Workbook,
  SHEET_ROWS,
  SHEET_COLUMNS,
  position,
  type WorkbookCell,
  type WorkbookSheet,
} from "@dipper/contracts";
import { CellValueType, LocaleType, Univer, type ICellData } from "@univerjs/core";
import { FUniver } from "@univerjs/core/facade";
import { FormulaExecutedStateType, UniverFormulaEnginePlugin } from "@univerjs/engine-formula";
import "@univerjs/engine-formula/facade";
import { UniverSheetsPlugin } from "@univerjs/sheets";
import "@univerjs/sheets/facade";
import { UniverSheetsFormulaPlugin } from "@univerjs/sheets-formula";
import "@univerjs/sheets-formula/facade";
import { Value } from "typebox/value";

function input(cell: WorkbookCell): ICellData {
  if (cell.formula !== undefined) {
    return { f: cell.formula };
  }
  if (cell.text !== undefined) {
    return { v: cell.text, t: CellValueType.STRING };
  }
  if (typeof cell.value === "boolean") {
    return { v: Number(cell.value), t: CellValueType.BOOLEAN };
  }
  return cell.value === undefined ? {} : { v: cell.value, t: CellValueType.NUMBER };
}

function sheetInput({ id, name, cells }: WorkbookSheet) {
  const cellData: Record<number, Record<number, ICellData>> = {};
  for (const [address, cell] of Object.entries(cells)) {
    const { row, column } = position(address);
    const line = (cellData[row] ??= {});
    line[column] = input(cell);
  }
  return { id, name, cellData, rowCount: SHEET_ROWS, columnCount: SHEET_COLUMNS };
}

async function recalculate(api: FUniver) {
  const formula = api.getFormula();
  const end = Promise.withResolvers<FormulaExecutedStateType>();
  const listen = formula.calculationEnd(end.resolve);
  try {
    const applied = formula.onCalculationResultApplied(12000);
    formula.executeCalculation();
    const [state] = await Promise.all([end.promise, applied]);
    if (state !== FormulaExecutedStateType.SUCCESS) {
      throw new Error("Calculation interrupted");
    }
  } finally {
    listen.dispose();
  }
}

async function evaluate(workbook: Workbook) {
  const engine = new Univer({ locale: LocaleType.EN_US, locales: { [LocaleType.EN_US]: {} } });
  try {
    engine.registerPlugin(UniverFormulaEnginePlugin);
    engine.registerPlugin(UniverSheetsPlugin);
    engine.registerPlugin(UniverSheetsFormulaPlugin);
    const api = FUniver.newAPI(engine);
    const book = api.createWorkbook({
      id: "workbook",
      name: "Workbook",
      locale: LocaleType.EN_US,
      sheetOrder: workbook.sheets.map(({ id }) => id),
      sheets: Object.fromEntries(workbook.sheets.map((sheet) => [sheet.id, sheetInput(sheet)])),
    });
    await recalculate(api);
    if (book.getCircularReferences().length > 0) {
      return { problem: "Circular reference. Check the formulas before calculating again." };
    }
    const values = workbook.sheets.map(({ id, cells }): [string, Record<string, unknown>] => {
      const sheet = book.getSheetBySheetId(id);
      if (!sheet) {
        throw new Error("Missing sheet");
      }
      const formulas = Object.entries(cells).filter(([, item]) => item.formula !== undefined);
      return [
        id,
        Object.fromEntries(formulas.map(([at]) => [at, sheet.getRange(at).getValue() ?? null])),
      ];
    });
    return { values: Object.fromEntries(values), errors: book.getAllFormulaError().length };
  } finally {
    engine.dispose();
  }
}

const source: unknown = workerData;
if (!Value.Check(Workbook, source)) {
  throw new Error("Invalid workbook");
}
parentPort?.postMessage(await evaluate(source));
