// PROTOTYPE #273. Only the sample source is simulated. Univer owns all calculations after load.
import {
  SetRangeFontFamilyCommand,
  SetRangeValuesMutation,
  UniverSheetsCorePreset,
} from "@univerjs/preset-sheets-core";
import enUS from "@univerjs/preset-sheets-core/locales/en-US";
import {
  createUniver,
  BooleanNumber,
  VerticalAlign,
  LocaleType,
  type ICellData,
  type IStyleData,
  type IWorkbookData,
} from "@univerjs/presets";
import "@univerjs/preset-sheets-core/lib/index.css";
import { initial, lines, model, period, type Cell } from "./plan.ts";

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
const sourceRows = [0, 3, 5];

function actuals(latest: boolean): Grid {
  const data = model(initial, latest).slice(0, 3);
  const header: Record<number, ICellData> = { 0: { v: "Acme · Monthly", s: band } };
  const cells: Grid = { 0: header };
  for (const [i, month] of data.entries()) {
    header[i + 1] = { v: period(i), s: band };
    for (const [row, index] of sourceRows.entries()) {
      const cell = month[index];
      if (!cell) {
        throw new Error("Missing source value");
      }
      const values = (cells[row + 1] ??= {
        0: { v: cell.name, s: { bl: BooleanNumber.TRUE, vt: VerticalAlign.MIDDLE } },
      });
      values[i + 1] = { v: cell.value, s: actual };
    }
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
        id: "actuals",
        name: "Actuals",
        cellData: actuals(false),
      },
      scratch: { ...dimensions, id: "scratch", name: "Scratch" },
    },
  };
}

export interface Editor {
  protectedSheet: Promise<void>;
  dispose: () => void;
  reveal: () => void;
  refresh: (latest: boolean) => boolean;
}
export function mount(container: HTMLElement): Editor {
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
    worksheet.setDefaultStyle({ ff: family });
  });
  book.insertDefinedName("actual_revenue", "Actuals!$B$2:$D$2");
  book.insertDefinedName("forecast_revenue", "Forecast!$E$2:$G$2");
  book.insertDefinedName("gross_profit", "Forecast!$E$6:$G$6");
  book.insertDefinedName("contribution", "Forecast!$E$11:$G$11");
  const mode = new MutationObserver(() => {
    univerAPI.toggleDarkMode(dark());
  });
  mode.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
  const permission = sheet.getWorksheetPermission();
  return {
    protectedSheet: permission
      .protect({ name: "Acme actuals" })
      .then(async () => permission.setReadOnly()),
    dispose: () => {
      newTab.dispose();
      mode.disconnect();
      // Let React finish removing the story before unmounting Univer's own React root.
      queueMicrotask(() => {
        univer.dispose();
      });
    },
    reveal: () => {
      book.setActiveSheet(sheet);
      sheet.setActiveRange(sheet.getRange("B2:D4"));
    },
    refresh: (latest: boolean) => {
      // A source refresh should never undo a person's edit or put the source on their undo stack.
      return univerAPI.syncExecuteCommand(SetRangeValuesMutation.id, {
        unitId: book.getId(),
        subUnitId: sheet.getSheetId(),
        cellValue: actuals(latest),
      });
    },
  };
}
