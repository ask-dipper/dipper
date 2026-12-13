// PROTOTYPE #273. Only the sample source is simulated. Univer owns all calculations after load.
import {
  InsertSheetMutation,
  SetDefinedNameMutation,
  type FWorkbook,
  type FWorksheet,
  SetRangeFontFamilyCommand,
  SetRangeValuesMutation,
  UniverSheetsCorePreset,
} from "@univerjs/preset-sheets-core";
import enUS from "@univerjs/preset-sheets-core/locales/en-US";
import {
  createUniver,
  mergeWorksheetSnapshotWithDefault,
  CellValueType,
  BooleanNumber,
  VerticalAlign,
  LocaleType,
  type ICellData,
  type IStyleData,
  type IWorkbookData,
} from "@univerjs/presets";
import "@univerjs/preset-sheets-core/lib/index.css";
import { initial, lines, model, period, type Cell } from "./plan.ts";

import {
  baseData,
  endColumn,
  startColumn,
  extent,
  sample,
  type Dataset,
  type Query,
} from "./warehouse.ts";

type Grid = Record<number, Record<number, ICellData>>;
const currency = '"$"#,##0;[Red]("$"#,##0);"-"';
// Univer draws into a canvas, so it needs resolved token values.
const style = getComputedStyle(document.documentElement);
const token = (name: string) => style.getPropertyValue(`--theme-${name}`).trim();
// Worksheet styles take a single family.
const family = token("font").replace(/,.*/, "").replaceAll('"', "").trim();
const blue = token("info");
const green = token("good");
const ink = token("text");
const band: IStyleData = {
  bg: { rgb: token("hover") },
  cl: { rgb: ink },
  bl: BooleanNumber.TRUE,
  vt: VerticalAlign.MIDDLE,
};
const actual: IStyleData = {
  cl: { rgb: blue },
  bg: { rgb: token("info-bg") },
  vt: VerticalAlign.MIDDLE,
  n: { pattern: currency },
};
// Use a neutral fill on the whole locked sheet, including unused cells.
const lockedFill = { rgb: token("hover") };
const lockedStyle = { ff: family, bg: lockedFill };
const sourceRows = [0, 3, 5];

function sourceGrid(data: Dataset, valueStyle: IStyleData = { ...actual, bg: lockedFill }): Grid {
  const header: Record<number, ICellData> = {};
  for (const [i, v] of data.headings.entries()) {
    header[i] = { v, s: band };
  }
  const cells: Grid = { 0: header };
  for (const [i, month] of data.months.entries()) {
    header[i + data.headings.length] = { v: month, s: band };
  }
  for (const [i, row] of data.rows.entries()) {
    const values: Record<number, ICellData> = {};
    for (const [j, v] of row.labels.entries()) {
      values[j] = { v, s: band };
    }
    for (const [col, v] of row.values.entries()) {
      values[col + data.headings.length] = { v, s: valueStyle };
    }
    cells[i + 1] = values;
  }
  return cells;
}

function csvGrid(rows: string[][]): Grid {
  const cells: Grid = {};
  for (const [i, row] of rows.entries()) {
    const values: Record<number, ICellData> = {};
    for (const [j, v] of row.entries()) {
      // Keep pasted formulas as literal text. Only plain decimal amounts become numbers.
      const number = i > 0 && /^-?(?:0|[1-9]\d*)(?:\.\d+)?$/.test(v) && v.length < 16;
      values[j] = number
        ? { v: Number(v), t: CellValueType.NUMBER }
        : { v, t: CellValueType.STRING, s: i === 0 ? band : null };
    }
    cells[i] = values;
  }
  return cells;
}

function format(row: number): string {
  if ([3, 4, 12].includes(row)) {
    return "0.0%";
  }
  return row === 9 ? '0.00"×"' : currency;
}
function entry(cell: Cell, month: number, index: number): ICellData {
  const row = lines[index] ?? index + 2;
  const col = String.fromCharCode(66 + month);
  const n = { pattern: format(row) };
  if (cell.kind === "Manual") {
    return {
      v: cell.driver === "spend" ? cell.value : cell.value / 100,
      s: { n, vt: VerticalAlign.MIDDLE, cl: { rgb: green }, bg: { rgb: token("good-bg") } },
    };
  }
  if (cell.kind === "Connected") {
    return { f: `=Actuals!${col}${String(sourceRows.indexOf(index) + 2)}`, s: actual };
  }
  return {
    f: cell.formula.replace("September!B2", "690000"),
    s: { ...([2, 6, 11].includes(row) ? band : { vt: VerticalAlign.MIDDLE }), n },
  };
}

function forecast(): Grid {
  const header: Record<number, ICellData> = {
    0: { v: "Operating plan", s: band },
    7: { v: "Q1 2027", s: band },
  };
  const cells: Grid = { 0: header };
  for (const [month, values] of model(initial, false).entries()) {
    header[month + 1] = { v: period(month), s: { ...band, cl: { rgb: month < 3 ? blue : ink } } };
    for (const [index, cell] of values.entries()) {
      const row = lines[index] ?? index + 2;
      const line = (cells[row - 1] ??= {
        0: { v: cell.name, s: [2, 6, 11].includes(row) ? band : { vt: VerticalAlign.MIDDLE } },
      });
      line[month + 1] = entry(cell, month, index);
    }
  }
  const rates: Record<number, string> = {
    3: "=G2/D2-1",
    4: "=H5/H2",
    9: '=IFERROR(H2/H8,"")',
    12: "=H11/H2",
  };
  for (const row of lines) {
    const line = cells[row - 1];
    if (!line) {
      throw new Error("Missing row");
    }
    line[7] = {
      f: rates[row] ?? `=SUM(E${String(row)}:G${String(row)})`,
      s: { ...band, n: { pattern: format(row) } },
    };
  }
  return cells;
}
const dimensions = {
  defaultStyle: { ff: family },
  rowCount: 500,
  columnCount: 52,
  defaultColumnWidth: 122,
  defaultRowHeight: 29,
  columnData: { 0: { w: 194 } },
};
function snapshot(): Partial<IWorkbookData> {
  return {
    id: "acme-plan",
    name: "Operating plan",
    sheetOrder: ["forecast", "actuals", "scratch"],
    sheets: {
      forecast: {
        ...dimensions,
        id: "forecast",
        name: "Forecast",
        cellData: forecast(),
        rowData: { 6: { h: 15 }, 9: { h: 15 } },
      },
      actuals: {
        ...dimensions,
        defaultStyle: lockedStyle,
        id: "actuals",
        name: "Actuals",
        cellData: sourceGrid(baseData(false)),
      },
      scratch: { ...dimensions, id: "scratch", name: "Scratch" },
    },
  };
}

export interface Editor {
  copyValues: (latest: boolean) => void;
  protectedSheet: Promise<void>;
  dispose: () => void;
  sources: (latest: boolean) => Dataset[];
  current: () => string;
  target: () => string | undefined;
  insert: (key: string) => void;
  connect: (query: Query, name: string, latest: boolean) => Promise<void>;
  add: (name?: string, rows?: string[][]) => void;
  reveal: (data: Dataset) => void;
  refresh: (latest: boolean) => boolean;
}
export function mount(
  container: HTMLElement,
  onSource: (name: string | undefined) => void,
): Editor {
  // Match the visible shell, including browsers that force dark colors outside the canvas.
  const dark = () =>
    document.documentElement.classList.contains("dark") ||
    Number(/\d+/.exec(getComputedStyle(container).color)?.[0]) > 160;
  const { univer, univerAPI } = createUniver({
    darkMode: dark(),
    locale: LocaleType.EN_US,
    locales: { [LocaleType.EN_US]: enUS },
    presets: [
      UniverSheetsCorePreset({
        container,
        ribbonType: "simple",
        sheets: { protectedRangeShadow: false },
        footer: { addSheetButtonConfig: { show: false } },
        menu: { [SetRangeFontFamilyCommand.id]: { hidden: true } },
        customFontFamily: { override: true, list: [{ value: family, label: family }] },
      }),
    ],
  });
  const book = univerAPI.createWorkbook(snapshot());
  const sheet = book.getSheetBySheetId("actuals");
  if (!sheet) {
    throw new Error("Missing Actuals");
  }
  const newTab = univerAPI.addEvent(univerAPI.Event.SheetCreated, ({ worksheet }) => {
    const existing = worksheet.getDefaultStyle();
    if (existing === undefined || existing === null) {
      worksheet.setDefaultStyle({ ff: family });
    }
  });
  const define = (key: string, ref: string) => {
    const range = book
      .newDefinedNameBuilder()
      .setName(key)
      .setRef(ref)
      .setScopeToWorkbook()
      .build();
    univerAPI.syncExecuteCommand(SetDefinedNameMutation.id, range);
  };
  registerRows(define, baseData(false));
  define("forecast_revenue", "Forecast!$E$2:$G$2");
  define("gross_profit", "Forecast!$E$6:$G$6");
  define("contribution", "Forecast!$E$11:$G$11");
  const mode = new MutationObserver(() => {
    univerAPI.toggleDarkMode(dark());
  });
  mode.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
  const sources = new Map<string, (latest: boolean) => Dataset>([["actuals", baseData]]);
  // Keep sheet protection in force. Only the permission dialog changes with the tab.
  const active = univerAPI.addEvent(univerAPI.Event.ActiveSheetChanged, ({ activeSheet }) => {
    const connected = sources.has(activeSheet.getSheetId());
    univerAPI.setPermissionDialogVisible(!connected);
    onSource(connected ? activeSheet.getSheetName() : undefined);
  });
  const guard = (event: { worksheet: FWorksheet; cancel?: boolean }) => {
    if (sources.has(event.worksheet.getSheetId())) {
      event.cancel = true;
    }
  };
  const deletion = univerAPI.addEvent(univerAPI.Event.BeforeSheetDelete, guard);
  const rename = univerAPI.addEvent(univerAPI.Event.BeforeSheetNameChange, guard);
  const write = (id: string, data: Dataset) =>
    univerAPI.syncExecuteCommand(SetRangeValuesMutation.id, {
      unitId: book.getId(),
      subUnitId: id,
      cellValue: sourceGrid(data),
    });
  return {
    protectedSheet: protect(sheet),
    dispose: () => {
      active.dispose();
      newTab.dispose();
      deletion.dispose();
      rename.dispose();
      mode.disconnect();
      // Let React finish removing the story before unmounting Univer's own React root.
      queueMicrotask(() => {
        univer.dispose();
      });
    },
    ...tabActions(book),
    copyValues: (latest) => {
      const read = sources.get(book.getActiveSheet().getSheetId());
      if (!read) {
        return;
      }
      const cellData = sourceGrid(read(latest), {
        n: { pattern: currency },
        vt: VerticalAlign.MIDDLE,
      });
      const copy = book.insertSheet(undefined, {
        sheet: { ...dimensions, columnCount: book.getActiveSheet().getMaxColumns(), cellData },
      });
      book.setActiveSheet(copy);
    },
    sources: (latest) => Array.from(sources.values(), (read) => read(latest)),
    connect: async (query, name, latest) => {
      const read = (fresh: boolean) => sample(query, name, fresh);
      const data = read(latest);
      checkName(book, data);
      const id = crypto.randomUUID();
      // Warehouse imports live outside the sheet's edit history, just like refresh.
      const added = univerAPI.syncExecuteCommand(InsertSheetMutation.id, {
        unitId: book.getId(),
        index: book.getSheets().length,
        sheet: mergeWorksheetSnapshotWithDefault({
          ...dimensions,
          columnCount: Math.max(dimensions.columnCount, data.months.length + data.headings.length),
          defaultStyle: lockedStyle,
          id,
          name: data.name,
          cellData: sourceGrid(data),
        }),
      });
      const imported = book.getSheetBySheetId(id);
      if (!added || !imported) {
        throw new Error("Could not create the warehouse tab.");
      }
      await protect(imported);
      registerRows(define, data);
      sources.set(id, read);
      book.setActiveSheet(imported);
    },
    refresh: (latest) => Array.from(sources).every(([id, read]) => write(id, read(latest))),
  };
}

async function protect(sheet: FWorksheet): Promise<void> {
  const permissions = sheet.getWorksheetPermission();
  await permissions.protect({ name: sheet.getSheetName() });
  await permissions.setReadOnly();
}

function checkName(book: FWorkbook, data: Dataset) {
  if (!/^[a-zA-Z][a-zA-Z0-9 _-]{0,30}$/.test(data.name)) {
    throw new Error(
      "Start with a letter and use up to 31 letters, digits, spaces, dashes or underscores.",
    );
  }
  if (
    book.getSheets().some((s) => s.getSheetName().toLowerCase() === data.name.toLowerCase()) ||
    data.rows.some((row) => book.getDefinedName(row.key))
  ) {
    throw new Error("This tab or its named ranges already exist. Choose another name.");
  }
}

function registerRows(define: (key: string, ref: string) => void, data: Dataset) {
  const end = endColumn(data);
  for (const [i, row] of data.rows.entries()) {
    const r = String(i + 2);
    define(row.key, `'${data.name}'!$${startColumn(data)}$${r}:$${end}$${r}`);
  }
}

function blankTarget(book: FWorkbook) {
  const range = book.getActiveRange();
  if (!range || range.getWidth() !== 1 || range.getHeight() !== 1 || !range.isBlank()) {
    return;
  }
  if (
    !book.getActiveSheet().getWorksheetPermission().canEditCell(range.getRow(), range.getColumn())
  ) {
    return;
  }
  return range;
}

function tabActions(
  book: FWorkbook,
): Pick<Editor, "add" | "reveal" | "current" | "target" | "insert"> {
  return {
    current: () => book.getActiveSheet().getSheetName(),
    target: () => blankTarget(book)?.getA1Notation(true),
    insert: (key) => {
      const range = blankTarget(book);
      if (!range || !book.getDefinedName(key)) {
        throw new Error("Choose a blank cell on an editable tab and try again.");
      }
      range.setValue({ f: `=SUM(${key})`, s: { n: { pattern: currency }, cl: { rgb: blue } } });
    },
    reveal: (data) => {
      const source = book.getSheetByName(data.name);
      if (!source) {
        throw new Error("The source tab is missing.");
      }
      book.setActiveSheet(source);
      source.setActiveRange(source.getRange(extent(data)));
    },
    add: (name, rows) => {
      if (name !== undefined) {
        if (!/^[a-zA-Z0-9 _-]{1,31}$/.test(name)) {
          throw new Error("Use letters, numbers, spaces, dashes or underscores.");
        }
        if (book.getSheets().some((s) => s.getSheetName().toLowerCase() === name.toLowerCase())) {
          throw new Error("That tab name is taken.");
        }
      }
      const sheet = { ...dimensions, cellData: csvGrid(rows ?? []) };
      book.insertSheet(name, { sheet });
    },
  };
}
