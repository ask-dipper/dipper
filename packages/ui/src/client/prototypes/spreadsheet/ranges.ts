// Local workbook for the range prototype. The sample app refers to stable IDs, not names.
import { address, initial, lines, period, type Book, type Cell } from "./plan.ts";
import { formatCount } from "../../data/format.ts";

export interface Area {
  id: string;
  name: string;
  ref: string;
  block?: boolean;
  locked: boolean;
  published: boolean;
  users: string[];
}
const outlook = "Q1 outlook";
const area = (name: string, ref: string, locked: boolean, users: string[] = []): Area => ({
  id: name,
  name,
  ref,
  locked,
  published: users.length > 0,
  users,
});
const defaults = [
  area("forecast_revenue", "E2:G2", true, [outlook]),
  area("gross_profit", "E6:G6", true, [outlook, "Cash flow forecast"]),
  area("contribution", "E11:G11", true, [outlook]),
  area("trial_price", "B16:D16", false),
];
export const columns = Array.from("ABCDEFGHIJKLMNOP");
export const rows = Array.from({ length: 40 }, (_, i) => i + 1);
export interface SheetState {
  name: string;
  ranges: Area[];
  notes: Record<string, string>;
  formats: Record<string, { bold?: boolean; italic?: boolean }>;
}
export const start: { inputs: typeof initial; refreshed: boolean; sheets: SheetState[] } = {
  inputs: initial,
  refreshed: false,
  sheets: [
    {
      name: "Forecast",
      ranges: defaults,
      notes: {
        A14: "Scratch calculations",
        A15: "Return rate",
        B15: "12%",
        C15: "10%",
        D15: "8%",
        A16: "Trial price",
        B16: "$89",
        C16: "$95",
        D16: "$99",
        A17: "Expected returns",
        B17: "=B15*B16",
        C17: "=C15*C16",
        D17: "=D15*D16",
        A19: "Check with finance",
        B19: "before launch",
      },
      formats: { A19: { italic: true }, B19: { italic: true }, A14: { bold: true } },
    },
    {
      name: "Actuals",
      ranges: [
        area("actual_revenue", "B2:D2", true, [outlook]),
        area("actual_cost", "B3:D3", true, ["Forecast"]),
        area("actual_spend", "B4:D4", true, ["Forecast"]),
      ],
      notes: { A6: "Source", B6: "Cube", A7: "Currency", B7: "USD" },
      formats: { A6: { bold: true }, A7: { bold: true } },
    },
    {
      name: "Assumptions",
      ranges: [
        area("growth_rate", "B2:D2", false, [outlook]),
        area("cost_rate", "B3:D3", false, [outlook]),
        area("marketing_budget", "B4:D4", false, [outlook]),
      ],
      notes: {
        A6: "Scenario notes",
        A7: "January",
        B7: "Launch campaign",
        A8: "March",
        B8: "Spring promotion",
      },
      formats: { A6: { bold: true }, B7: { italic: true }, B8: { italic: true } },
    },
    {
      name: "Scratch",
      ranges: [area("discount_rate", "B3:D3", false)],
      notes: {
        A1: "Promotion test",
        B1: "Jan 2027",
        C1: "Feb 2027",
        D1: "Mar 2027",
        A2: "Forecast revenue",
        B2: "=Forecast!E2",
        C2: "=Forecast!F2",
        D2: "=Forecast!G2",
        A3: "Extra discount",
        B3: "5%",
        C3: "8%",
        D3: "10%",
        A4: "Discount cost",
        B4: "=B2*B3",
        C4: "=C2*C3",
        D4: "=D2*D3",
        A6: "Net after discount",
        B6: "=B2-B4",
        C6: "=C2-C4",
        D6: "=D2-D4",
      },
      formats: { A1: { bold: true }, A6: { bold: true } },
    },
  ],
};
export function rectangle(a: string, b: string): string[] {
  const left = Math.min(a.charCodeAt(0), b.charCodeAt(0));
  const right = Math.max(a.charCodeAt(0), b.charCodeAt(0));
  const top = Math.min(Number(a.slice(1)), Number(b.slice(1)));
  const bottom = Math.max(Number(a.slice(1)), Number(b.slice(1)));
  return rows
    .filter((r) => r >= top && r <= bottom)
    .flatMap((r) =>
      columns
        .filter((c) => c.charCodeAt(0) >= left && c.charCodeAt(0) <= right)
        .map((c) => c + String(r)),
    );
}
export function cells(ref: string): string[] {
  const [a = "", b = a] = ref.split(":");
  return rectangle(a, b);
}
export function bounds(ids: string[]): string {
  return ids.length > 1 ? [ids[0], ids.at(-1)].join(":") : (ids[0] ?? "");
}
export function byCell(ranges: Area[]): Map<string, Area> {
  const indexed = new Map<string, Area>();
  for (const range of ranges) {
    for (const id of cells(range.ref)) {
      if (range.block !== true || !indexed.has(id) || range.locked) {
        indexed.set(id, range);
      }
    }
  }
  return indexed;
}
const actualRows = [0, 3, 5];
const assumptionRows = [1, 2, 5];
export function monthIndex(name: string, id: string): number {
  return id.charCodeAt(0) - 66 + (name === "Assumptions" ? 3 : 0);
}
export function fixed(book: Book, name: string): Map<string, Cell> {
  const entries = new Map<string, Cell>();
  for (const [i, month] of book.entries()) {
    const source = i < 3 ? "Actuals" : "Assumptions";
    const rowsHere = i < 3 ? actualRows : assumptionRows;
    for (const [j, cell] of month.entries()) {
      const linked = rowsHere.indexOf(j);
      const sourceId = String.fromCharCode(66 + (i % 3)) + String(linked + 2);
      if (name === source && linked >= 0) {
        entries.set(sourceId, cell);
      }
      if (name !== "Forecast") {
        continue;
      }
      const ref = `${source}!${sourceId}`;
      entries.set(
        address(i, j),
        linked < 0
          ? cell
          : {
              ...cell,
              formula: `=${ref}`,
              refs: [ref],
              detail: cell.driver
                ? `Edits also update ${ref}.`
                : `Linked from ${ref}. ${cell.detail}`,
            },
      );
    }
  }
  return entries;
}
export function caption(book: Book, id: string, name: string): string | undefined {
  const r = Number(id.slice(1));
  const forecast = name === "Forecast";
  if (!forecast && name !== "Actuals" && name !== "Assumptions") {
    return undefined;
  }
  if (r === 1 && id.charCodeAt(0) <= (forecast ? 71 : 68)) {
    return id === "A1" ? name : period(monthIndex(name, id));
  }
  const index = forecast
    ? lines.indexOf(r)
    : (name === "Actuals" ? actualRows : assumptionRows)[r - 2];
  return id.startsWith("A") && index !== undefined ? book[0]?.[index]?.name : undefined;
}
export interface Page {
  sheet: SheetState;
  values: Map<string, Cell>;
}
export function resolveRef(
  ref: string,
  page: Page,
  pages: Page[],
): { page: Page; id: string } | undefined {
  const [prefix = "", local] = ref.split("!");
  if (local === undefined) {
    return { page, id: prefix.toUpperCase() };
  }
  const target = pages.find((p) => p.sheet.name.toLowerCase() === prefix.toLowerCase());
  return target ? { page: target, id: local.toUpperCase() } : undefined;
}
export function references(id: string, page: Page): string[] {
  const direct = page.values.get(id)?.refs;
  if (direct) {
    return direct;
  }
  const raw = page.sheet.notes[id] ?? "";
  return raw.startsWith("=")
    ? [...new Set(raw.match(/(?:[a-z][a-z0-9_]*!)?[a-p]\d+/giu) ?? [])]
    : [];
}
export function dependents(id: string, page: Page, pages: Page[]): string[] {
  const result: string[] = [];
  for (const candidate of pages) {
    const local = candidate.sheet.name === page.sheet.name;
    for (const key of [...candidate.values.keys(), ...Object.keys(candidate.sheet.notes)]) {
      if (
        references(key, candidate).some((ref) => {
          const target = resolveRef(ref, candidate, pages);
          return target?.page.sheet.name === page.sheet.name && target.id === id;
        })
      ) {
        result.push(local ? key : `${candidate.sheet.name}!${key}`);
      }
    }
  }
  return result;
}
export function kind(range: Area, values: Map<string, Cell>, sheet: SheetState): string {
  const first = cells(range.ref)[0] ?? "";
  const cell = values.get(first);
  if (cell?.kind === "Connected") {
    return "Connected";
  }
  if (cell?.kind === "Calculated" || sheet.notes[first]?.startsWith("=") === true) {
    return "Calculated";
  }
  return "Input";
}
export function protection(range: Area, values: Map<string, Cell>): string | undefined {
  const fixedKind = cells(range.ref)
    .map((id) => values.get(id))
    .find((c) => c !== undefined && !c.driver);
  if (fixedKind?.kind === "Connected") {
    return "Values refresh from Cube.";
  }
  if (fixedKind) {
    return "This sample uses a fixed plan formula.";
  }
  return undefined;
}
// Scratch cells support a single arithmetic operation on two numbers or cell references.
function scalar(raw: string): number {
  const text = raw.trim().replaceAll(/[$,%]/gu, "");
  return text ? Number(text) / (raw.endsWith("%") ? 100 : 1) : Number.NaN;
}
function evaluate(id: string, page: Page, pages: Page[], path: string[]): number {
  const { sheet, values } = page;
  const key = `${sheet.name}!${id}`;
  if (path.includes(key) || path.length > 15) {
    return Number.NaN;
  }
  const cell = values.get(id);
  if (cell) {
    return cell.text.endsWith("%") ? cell.value / 100 : cell.value;
  }
  const raw = sheet.notes[id]?.trim() ?? "";
  if (!raw.startsWith("=")) {
    return scalar(raw);
  }
  const match =
    /^=\s*((?:[a-z][a-z0-9_]*!)?[A-P]\d+|\d+(?:\.\d+)?%?)\s*(?:([-+*/])\s*((?:[a-z][a-z0-9_]*!)?[A-P]\d+|\d+(?:\.\d+)?%?))?\s*$/iu.exec(
      raw,
    );
  if (!match) {
    return Number.NaN;
  }
  function read(part = ""): number {
    if (!/^[a-z]/iu.test(part)) {
      return scalar(part);
    }
    const target = resolveRef(part, page, pages);
    return target ? evaluate(target.id, target.page, pages, [...path, key]) : Number.NaN;
  }
  if (match[2] === undefined) {
    return read(match[1]);
  }
  const a = read(match[1]),
    b = read(match[3]);
  switch (match[2]) {
    case "+":
      return a + b;
    case "-":
      return a - b;
    case "*":
      return a * b;
    default:
      return a / b;
  }
}
export function scratch(id: string, page: Page, pages: Page[]): string {
  const { sheet } = page;
  const raw = sheet.notes[id] ?? "";
  if (!raw.startsWith("=")) {
    return raw;
  }
  const n = evaluate(id, page, pages, []);
  if (!Number.isFinite(n)) {
    return "#CHECK!";
  }
  return formatCount(Math.round(n * 100) / 100);
}
