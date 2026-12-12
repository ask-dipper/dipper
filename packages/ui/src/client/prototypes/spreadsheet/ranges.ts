// Local workbook for the range prototype. The sample app refers to stable IDs, not names.
import { address, initial, lines, period, type Book, type Cell } from "./plan.ts";
import { formatCount } from "../../data/format.ts";

export interface Area {
  id: string;
  name: string;
  ref: string;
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
  area("actual_revenue", "B2:D2", true, [outlook]),
  area("forecast_revenue", "E2:G2", true, [outlook]),
  area("growth_rate", "E3:G3", false, [outlook]),
  area("cost_rate", "E4:G4", false, [outlook]),
  area("gross_profit", "E6:G6", true, [outlook, "Cash flow forecast"]),
  area("marketing_budget", "E8:G8", false, [outlook]),
  area("contribution", "E11:G11", true, [outlook]),
  area("trial_price", "B16:D16", false),
];
export const columns = Array.from("ABCDEFGHIJKLMNOP");
export const rows = Array.from({ length: 40 }, (_, i) => i + 1);
export interface SheetState {
  ranges: Area[];
  notes: Record<string, string>;
  formats: Record<string, { bold?: boolean; italic?: boolean }>;
}
export const start = {
  inputs: initial,
  refreshed: false,
  sheet: {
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
  } satisfies SheetState,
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
      indexed.set(id, range);
    }
  }
  return indexed;
}
export function fixed(book: Book): Map<string, Cell> {
  const entries = new Map<string, Cell>();
  for (const [i, month] of book.entries()) {
    for (const [j, cell] of month.entries()) {
      entries.set(address(i, j), cell);
    }
  }
  return entries;
}
export function caption(book: Book, id: string): string | undefined {
  const r = Number(id.slice(1));
  if (r === 1 && id.charCodeAt(0) <= 71) {
    return id === "A1" ? "Operating plan" : period(id.charCodeAt(0) - 66);
  }
  return id.startsWith("A") ? book[0]?.[lines.indexOf(r)]?.name : undefined;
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
function evaluate(
  id: string,
  sheet: SheetState,
  values: Map<string, Cell>,
  path: string[],
): number {
  if (path.includes(id) || path.length > 15) {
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
    /^=\s*([A-P]\d+|\d+(?:\.\d+)?%?)\s*([-+*/])\s*([A-P]\d+|\d+(?:\.\d+)?%?)\s*$/iu.exec(raw);
  if (!match) {
    return Number.NaN;
  }
  const read = (part = "") =>
    /^[A-P]/iu.test(part)
      ? evaluate(part.toUpperCase(), sheet, values, [...path, id])
      : scalar(part);
  const a = read(match[1]),
    b = read(match[3]);
  switch (match[2] ?? "") {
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
export function scratch(id: string, sheet: SheetState, values: Map<string, Cell>): string {
  const raw = sheet.notes[id] ?? "";
  if (!raw.startsWith("=")) {
    return raw;
  }
  const n = evaluate(id, sheet, values, []);
  if (!Number.isFinite(n)) {
    return "#CHECK!";
  }
  return formatCount(Math.round(n * 100) / 100);
}
