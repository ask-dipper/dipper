// Stock and sales from the Cube model, as whoever asks, for the products orders.yaml lists.
import type { Context } from "../command.ts";
import { addDays, todayIn } from "../dates/calendar.ts";
import { CommandError } from "../errors.ts";
import { coverageOf } from "../query/coverage.ts";
import { everyRow, type Query } from "../query/run.ts";
import { PACE_DAYS, type Item } from "./plan.ts";
import type { OrdersFile } from "./schema.ts";

const DAY = 86_400_000;
/** The most rows a read takes: one for each product and name. */
const MOST = 20_000;
/** Stock older than this says too little about today to order from. */
const STALE = 3 * DAY;

type Row = Readonly<Record<string, unknown>>;

const numberIn = (row: Row, name: string | undefined): number =>
  name === undefined ? 0 : Number(row[name] ?? 0);
const textIn = (row: Row, name: string | undefined): string | undefined => {
  const value = name === undefined ? undefined : row[name];
  return typeof value === "string" && value !== "" ? value : undefined;
};

async function rowsFor(context: Context, query: Query): Promise<readonly Row[]> {
  const read = await everyRow(query, context, MOST);
  if (read.some(({ result }) => result.truncated)) {
    throw new CommandError("conflict", "There are too many products to read at once.");
  }
  return read.flatMap(({ result }) => result.rows);
}

/** The first and last day of the newest whole days whose sales are all in. */
async function paceDays(context: Context, { sales }: OrdersFile): Promise<[string, string]> {
  const { timezone } = context;
  const asOf = await coverageOf(context, [sales.units]);
  const now = context.now();
  const until = asOf !== null && Date.parse(asOf) < now.getTime() ? new Date(asOf) : now;
  const last = addDays(todayIn(timezone, until), -1);
  return [addDays(last, 1 - PACE_DAYS), last];
}

const only = (member: string, skus: readonly string[]) => [
  { member, operator: "equals" as const, values: [...skus] },
];

/** Units sold of each product from one day to another, both included. */
export async function soldOf(
  context: Context,
  { sales }: OrdersFile,
  skus: readonly string[],
  days: readonly [string, string],
): Promise<ReadonlyMap<string, number>> {
  const rows = await rowsFor(context, {
    measures: [sales.units],
    dimensions: [sales.sku],
    timeDimensions: [{ dimension: sales.date, dateRange: [...days] }],
    filters: only(sales.sku, skus),
  });
  const sold = new Map<string, number>();
  for (const row of rows) {
    const sku = textIn(row, sales.sku) ?? "";
    sold.set(sku, (sold.get(sku) ?? 0) + numberIn(row, sales.units));
  }
  return sold;
}

interface Shelf {
  readonly title: string | undefined;
  readonly onHand: number;
  readonly incoming: number;
}

async function mustBeFresh(context: Context, hand: string): Promise<void> {
  const asOf = await coverageOf(context, [hand]);
  if (asOf !== null && context.now().getTime() - Date.parse(asOf) > STALE) {
    throw new CommandError(
      "conflict",
      `The stock numbers are from ${asOf.slice(0, 10)}, which is too old to order from.`,
    );
  }
}

/** One product's shelves together, such as the same SKU under two names. */
const added = (before: Shelf | undefined, more: Shelf): Shelf =>
  before === undefined
    ? more
    : {
        title: before.title ?? more.title,
        onHand: before.onHand + more.onHand,
        incoming: before.incoming + more.incoming,
      };

async function shelves(
  context: Context,
  { stock }: OrdersFile,
  skus: readonly string[],
): Promise<ReadonlyMap<string, Shelf>> {
  const { sku: member, title, on_hand: hand, incoming } = stock;
  await mustBeFresh(context, hand);
  const rows = await rowsFor(context, {
    measures: [hand, ...(incoming === undefined ? [] : [incoming])],
    dimensions: [member, ...(title === undefined ? [] : [title])],
    filters: only(member, skus),
  });
  const found = new Map<string, Shelf>();
  for (const row of rows) {
    const sku = textIn(row, member) ?? "";
    const [onHand, coming] = [numberIn(row, hand), numberIn(row, incoming)];
    found.set(sku, added(found.get(sku), { title: textIn(row, title), onHand, incoming: coming }));
  }
  return found;
}

/** These products as they stand now, without any the model has no stock of. */
export async function readItems(
  context: Context,
  setup: OrdersFile,
  skus: readonly string[] = Object.keys(setup.products),
): Promise<Item[]> {
  const known = skus.filter((sku) => Object.hasOwn(setup.products, sku));
  if (known.length === 0) {
    return [];
  }
  const [shelf, sold] = await Promise.all([
    shelves(context, setup, known),
    paceDays(context, setup).then(async (days) => soldOf(context, setup, known, days)),
  ]);
  return known.flatMap((sku) => {
    const [product, found] = [setup.products[sku], shelf.get(sku)];
    const supplier = product && setup.suppliers[product.supplier];
    if (product === undefined || supplier === undefined || found === undefined) {
      return [];
    }
    return [
      {
        ...{ sku, title: found.title ?? sku, onHand: found.onHand },
        available: found.onHand + found.incoming,
        daily: (sold.get(sku) ?? 0) / PACE_DAYS,
        ...{ supplier: product.supplier, price: product.price, pack: product.pack ?? 1 },
        leadDays: supplier.lead_days,
      },
    ];
  });
}
