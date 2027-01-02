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
import {
  CellValueType,
  LocaleType,
  Univer,
  Range,
  type ICellData,
  type IRange,
} from "@univerjs/core";
import { FUniver } from "@univerjs/core/facade";
import {
  ErrorType,
  FormulaDataModel,
  FormulaExecutedStateType,
  UniverFormulaEnginePlugin,
} from "@univerjs/engine-formula";
import "@univerjs/engine-formula/facade";
import { UniverSheetsPlugin } from "@univerjs/sheets";
import type { FWorksheet } from "@univerjs/sheets/facade";
import "@univerjs/sheets/facade";
import { UniverSheetsFormulaPlugin } from "@univerjs/sheets-formula";
import "@univerjs/sheets-formula/facade";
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

function reference(sheetId: string, range: IRange) {
  return {
    sheetId,
    firstRow: range.startRow,
    lastRow: range.endRow,
    firstColumn: range.startColumn,
    lastColumn: range.endColumn,
  };
}

/** The cells each array formula fills, by its sheet, row and column. */
type Spills = Record<string, Record<number, Record<number, IRange>>>;

async function dependencies(api: FUniver, spills: Spills) {
  const trees = await api.getFormula().getAllDependencyTrees(4000);
  return trees.map(({ row, column, subUnitId, rangeList }) => {
    const spill = spills[subUnitId]?.[row]?.[column];
    return {
      sheetId: subUnitId,
      address: addressOf(row, column),
      sources: rangeList.map(({ sheetId, range }) => reference(sheetId, range)),
      ...(spill ? { spill: reference(subUnitId, spill) } : {}),
    };
  });
}

/** What a sheet's formulas give, in their own cells and in the others an array formula fills. */
function results(sheet: FWorksheet, { cells }: WorkbookSheet, spills: Spills[string] = {}) {
  const values: Record<string, unknown> = {};
  function read(row: number, column: number) {
    const cell = sheet.getRange(row, column).getCellData();
    const value = cell?.v ?? null;
    values[addressOf(row, column)] = cell?.t === CellValueType.BOOLEAN ? Boolean(value) : value;
  }
  for (const [address, cell] of Object.entries(cells)) {
    if (cell.formula === undefined) {
      continue;
    }
    const { row, column } = position(address);
    read(row, column);
    const spill = spills[row]?.[column];
    if (spill && values[address] !== ErrorType.SPILL) {
      Range.foreach(spill, read);
    }
  }
  return values;
}

/** The most cells of a circular reference to name. */
const MOST_CELLS = 5;

function circularProblem(
  workbook: Workbook,
  found: readonly { readonly sheetId: string; readonly row: number; readonly column: number }[],
): string {
  const cells = found.slice(0, MOST_CELLS).map(({ sheetId, row, column }) => {
    const sheet = workbook.sheets.find(({ id }) => id === sheetId);
    return `${sheet?.name ?? sheetId}!${addressOf(row, column)}`;
  });
  return `Circular reference in ${cells.join(", ")}. Check the formulas before calculating again.`;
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
    for (const named of workbook.ranges ?? []) {
      const sheet = workbook.sheets.find((item) => item.id === named.sheetId);
      if (sheet) {
        book.insertDefinedName(named.name, definedReference(sheet.name, named.range));
      }
    }
    await recalculate(api);
    const circular = book.getCircularReferences();
    if (circular.length > 0) {
      return { problem: circularProblem(workbook, circular) };
    }
    const model = engine.__getInjector().get(FormulaDataModel);
    const spills = model.getArrayFormulaRange()[book.getId()] ?? {};
    const values = workbook.sheets.map((item): [string, Record<string, unknown>] => {
      const sheet = book.getSheetBySheetId(item.id);
      if (!sheet) {
        throw new Error("Missing sheet");
      }
      return [item.id, results(sheet, item, spills[item.id])];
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
      dependencies: await dependencies(api, spills),
    };
  } finally {
    engine.dispose();
  }
}

const source = await nextJob();
if (!Value.Check(Workbook, source)) {
  throw new Error("Invalid workbook");
}
parentPort?.postMessage(await evaluate(source));
