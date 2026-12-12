// Throwaway Acme model. Keep numbers and formulas identical across all three views.
import { formatCount } from "../../data/format.ts";

export const months = ["Oct", "Nov", "Dec", "Jan", "Feb", "Mar"];
export const drivers = {
  growth: {
    name: "Revenue growth",
    min: -20,
    max: 30,
    step: 0.5,
    note: "Change from the previous month. Later months build on this one.",
  },
  cost: {
    name: "Cost of goods rate",
    min: 10,
    max: 80,
    step: 0.5,
    note: "The share of net revenue spent on products sold.",
  },
  spend: {
    name: "Marketing spend",
    min: 0,
    max: 400000,
    step: 1000,
    note: "Planned marketing expenses for this month.",
  },
};
export type Driver = keyof typeof drivers;
export type Inputs = Record<Driver, number>;
export const initial: Inputs[] = [
  { growth: 5, cost: 38, spend: 200000 },
  { growth: 4, cost: 37, spend: 210000 },
  { growth: 6, cost: 36, spend: 225000 },
];
export const money = (value: number): string =>
  `${value < 0 ? "−" : ""}$${formatCount(Math.abs(Math.round(value)))}`;
const percent = (value: number): string => `${formatCount(Math.round(value * 10) / 10)}%`;
export const display = (key: Driver, value: number): string =>
  key === "spend" ? money(value) : percent(value);
export const period = (i: number): string => `${months[i] ?? ""} ${i < 3 ? "2026" : "2027"}`;
export interface Cell {
  name: string;
  value: number;
  text: string;
  kind: "Connected" | "Manual" | "Calculated";
  detail: string;
  formula: string;
  driver?: Driver;
  refs: string[];
}
export const lines = [2, 3, 4, 5, 6, 8, 9, 11, 12];
export const address = (month: number, row: number): string =>
  String.fromCharCode(66 + month) + String(lines[row] ?? row + 2);
const connected = (name: string, value: number, metric: string, i: number): Cell => ({
  name,
  value,
  text: money(value),
  kind: "Connected",
  detail: metric,
  formula: `=METRIC("${metric}", ${String.fromCharCode(66 + i)}$1)`,
  refs: [],
});
function manual(driver: Driver, value: number): Cell {
  const { name, note } = drivers[driver];
  const text = display(driver, value);
  return { name, value, driver, text, kind: "Manual", detail: note, formula: text, refs: [] };
}
function calc(
  name: string,
  value: number,
  detail: string,
  formula: string,
  refs: string[],
  rate = false,
): Cell {
  return {
    name,
    value,
    text: rate ? percent(value) : money(value),
    kind: "Calculated",
    detail,
    formula,
    refs,
  };
}
function monthCells(
  i: number,
  previous: number,
  revenue: number,
  cogs: number,
  spend: number,
  assumption?: Inputs,
): Cell[] {
  const ref = (r: number) => address(i, r);
  const prev = address(i - 1, 0);
  const profit = revenue - cogs;
  const contribution = profit - spend;
  return [
    assumption
      ? calc(
          "Net revenue",
          revenue,
          "Prior revenue × (1 + revenue growth)",
          `=ROUND(${prev}*(1+${ref(1)}),0)`,
          [prev, ref(1)],
        )
      : connected("Net revenue", revenue, "sales.net_revenue", i),
    assumption
      ? manual("growth", assumption.growth)
      : calc(
          drivers.growth.name,
          (revenue / previous - 1) * 100,
          "Change from the previous month",
          `=${ref(0)}/${i === 0 ? "September!B2" : prev}-1`,
          [ref(0), ...(i === 0 ? [] : [prev])],
          true,
        ),
    assumption
      ? manual("cost", assumption.cost)
      : calc(
          drivers.cost.name,
          (cogs / revenue) * 100,
          "Cost of goods ÷ net revenue",
          `=${ref(3)}/${ref(0)}`,
          [ref(3), ref(0)],
          true,
        ),
    assumption
      ? calc(
          "Cost of goods",
          cogs,
          "Net revenue × cost of goods rate",
          `=ROUND(${ref(0)}*${ref(2)},0)`,
          [ref(0), ref(2)],
        )
      : connected("Cost of goods", cogs, "sales.cogs", i),
    calc("Gross profit", profit, "Net revenue less cost of goods", `=${ref(0)}-${ref(3)}`, [
      ref(0),
      ref(3),
    ]),
    assumption
      ? manual("spend", spend)
      : connected(drivers.spend.name, spend, "marketing.spend", i),
    {
      ...calc(
        "Marketing efficiency",
        spend ? revenue / spend : 0,
        "Net revenue ÷ marketing spend",
        `=IFERROR(${ref(0)}/${ref(5)},"")`,
        [ref(0), ref(5)],
      ),
      text: spend ? `${(revenue / spend).toFixed(2)}×` : "—",
    },
    calc(
      "Contribution",
      contribution,
      "Gross profit less marketing spend",
      `=${ref(4)}-${ref(5)}`,
      [ref(4), ref(5)],
    ),
    calc(
      "Contribution margin",
      (contribution / revenue) * 100,
      "Contribution ÷ net revenue",
      `=${ref(7)}/${ref(0)}`,
      [ref(7), ref(0)],
      true,
    ),
  ];
}
export function model(inputs: Inputs[], refresh: boolean): Cell[][] {
  let prev = refresh ? 955000 : 940000;
  const result = [
    monthCells(0, 690000, 725000, 290000, 152000),
    monthCells(1, 725000, 820000, 319800, 164000),
    monthCells(2, 820000, prev, 357200, 188000),
  ];
  for (const [i, entry] of inputs.entries()) {
    const rev = Math.round(prev * (1 + entry.growth / 100));
    result.push(
      monthCells(i + 3, prev, rev, Math.round((rev * entry.cost) / 100), entry.spend, entry),
    );
    prev = rev;
  }
  return result;
}
export type Book = ReturnType<typeof model>;
export function cellAt(book: Book, col: number, row: number): Cell {
  const cell = book[col]?.[row];
  if (!cell) {
    throw new Error("Cell outside the sample plan");
  }
  return cell;
}
export function quarter(book: Book, row: number): number {
  return book.slice(3).reduce((sum, col) => sum + (col[row]?.value ?? 0), 0);
}

export interface PlanProps {
  book: Book;
  col: number;
  row: number;
  select: (col: number, row: number) => void;
  change: (col: number, driver: Driver, value: number) => void;
  locked: (driver: Driver) => boolean;
}
