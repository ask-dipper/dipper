// A made-up shop whose stock goes down each day and up again when a supplier's order arrives.
import type { Supplier } from "../supplier/supplier.ts";
import type { Item, Stock } from "./stock.ts";

const DAY = 86_400_000;
export interface Line extends Omit<Item, "sold_28_days" | "on_hand"> {
  on_hand: number;
  /** How many sell on a day, counted from the start. */
  daily: (day: number) => number;
}

export interface Shop { readonly stock: Stock; readonly supplier: Supplier; readonly sent: { to: string; name: string; csv: string }[]; readonly lines: Line[] }

export function fakeShop(start: Date, now: () => Date, lines: Line[]): Shop {
  const sent: Shop["sent"] = [];
  const arrivals: { sku: string; quantity: number; day: number }[] = [];
  const dayOf = (at: Date): number => Math.floor((at.getTime() - start.getTime()) / DAY);
  /** Day by day, since nobody can buy what isn't there. */
  const until = (line: Line, today: number): { on_hand: number; sold: number[] } => {
    let left = line.on_hand;
    const each: number[] = [];
    for (let day = 0; day < today; day += 1) {
      left += arrivals.filter(({ sku, day: due }) => sku === line.sku && due === day).reduce((all, { quantity }) => all + quantity, 0);
      each.push(Math.min(left, line.daily(day)));
      left -= each.at(-1) ?? 0;
    }
    left += arrivals.filter(({ sku, day }) => sku === line.sku && day === today).reduce((all, { quantity }) => all + quantity, 0);
    return { on_hand: left, sold: each };
  };
  const sold = (line: Line, from: number, to: number): number => {
    const { sold: each } = until(line, to);
    let total = 0;
    for (let day = from; day < to; day += 1) total += day < 0 ? line.daily(day) : each[day] ?? 0;
    return total;
  };
  return {
    sent,
    lines,
    stock: {
      async read() {
        const today = dayOf(now());
        return lines.map(({ daily, ...line }) => ({
          ...line,
          on_hand: until({ ...line, daily }, today).on_hand,
          sold_28_days: sold({ ...line, daily }, today - 28, today),
        }));
      },
      async sold(sku, from, to) {
        const line = lines.find((each) => each.sku === sku);
        return line === undefined ? 0 : sold(line, dayOf(from), dayOf(to));
      },
    },
    async supplier(order) {
      sent.push(order);
      const [sku = "", quantity = "0"] = (order.csv.split("\n")[1] ?? "").split(",");
      const lead = lines.find((line) => line.sku === sku)?.lead_days ?? 0;
      arrivals.push({ sku, quantity: Number(quantity), day: dayOf(now()) + lead });
    },
  };
}
