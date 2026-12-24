// The engine loads only inside a disposable, memory-limited worker. No client files,
// connection settings or query credentials cross into the calculation.
import { parentPort } from "node:worker_threads";
import {
  Workbook,
  addressOf,
  definedReference,
  SHEET_ROWS,
  SHEET_COLUMNS,
  position,
  type WorkbookCell,
  type WorkbookSheet,
} from "@dipper/contracts";
import { CellValueType, LocaleType, Univer, type ICellData } from "@univerjs/core";
import { FUniver } from "@univerjs/core/facade";
import {
  BaseFunction,
  FormulaExecutedStateType,
  NumberValueObject,
  UniverFormulaEnginePlugin,
  type IUniverEngineFormulaConfig,
} from "@univerjs/engine-formula";
import "@univerjs/engine-formula/facade";
import { UniverSheetsPlugin } from "@univerjs/sheets";
import "@univerjs/sheets/facade";
import { UniverSheetsFormulaPlugin } from "@univerjs/sheets-formula";
import "@univerjs/sheets-formula/facade";
import Type from "typebox";
import { Value } from "typebox/value";
import { nextJob } from "./job.ts";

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

async function dependencies(api: FUniver) {
  const trees = await api.getFormula().getAllDependencyTrees(4000);
  return trees.map(({ row, column, subUnitId, rangeList }) => ({
    sheetId: subUnitId,
    address: addressOf(row, column),
    sources: rangeList.map(({ sheetId, range }) => ({
      sheetId,
      firstRow: range.startRow,
      lastRow: range.endRow,
      firstColumn: range.startColumn,
      lastColumn: range.endColumn,
    })),
  }));
}

/** The spreadsheet number of 1 January 1970, counting days as Excel does. */
const EPOCH_DAY = 25_569;

/**
 * TODAY and NOW at the client's clock. The engine's own read the server's time zone. Their number
 * formats are the engine's, which ISDATE and others go by.
 */
function clockFunctions(clock: string): Partial<IUniverEngineFormulaConfig> {
  const now = Date.parse(`${clock}Z`) / 86_400_000 + EPOCH_DAY;
  const answering = (value: number, pattern: string) =>
    class extends BaseFunction {
      override minParams = 0;
      override maxParams = 0;
      override calculate() {
        return NumberValueObject.create(value, pattern);
      }
    };
  return {
    function: [
      [answering(Math.floor(now), "yyyy/mm/dd;@"), "TODAY"],
      [answering(now, "yyyy/mm/dd hh:mm"), "NOW"],
    ],
  };
}

async function evaluate(workbook: Workbook, clock: string) {
  const engine = new Univer({ locale: LocaleType.EN_US, locales: { [LocaleType.EN_US]: {} } });
  try {
    engine.registerPlugin(UniverFormulaEnginePlugin, clockFunctions(clock));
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
    for (const named of workbook.ranges ?? []) {
      const sheet = workbook.sheets.find((item) => item.id === named.sheetId);
      if (sheet) {
        book.insertDefinedName(named.name, definedReference(sheet.name, named.range));
      }
    }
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
    return {
      values: Object.fromEntries(values),
      errors: book
        .getAllFormulaError()
        // Reserved warehouse slots display #N/A deliberately. Only errors in authored
        // formulas (including references to those slots) need to block publication.
        .filter((e) =>
          workbook.sheets.some((sheet) => sheet.name === e.sheetName && sheet.kind === "sheet"),
        )
        .map((e) => `${e.sheetName}!${addressOf(e.row, e.column)} ${e.errorType}`),
      dependencies: await dependencies(api),
    };
  } finally {
    engine.dispose();
  }
}

const job = await nextJob();
if (!Value.Check(Type.Object({ book: Workbook, clock: Type.String() }), job)) {
  throw new Error("Invalid workbook");
}
parentPort?.postMessage(await evaluate(job.book, job.clock));
