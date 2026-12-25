// Whether an order can go out as it is written, with everything read again: its set-up, its price,
// its supplier, what is on its way, and whether it is still needed.
import { createHash } from "node:crypto";
import { parseAccess } from "../access/access.ts";
import { readAccessFile } from "../access/file.ts";
import type { Context } from "../command.ts";
import { CommandError } from "../errors.ts";
import { kept } from "../kept.ts";
import { ordersSetup } from "./file.ts";
import { count, isComing, money, neededOf, type Item } from "./plan.ts";
import {
  newestOf,
  TO_SUPPLIERS,
  type Order,
  type OrdersFile,
  type OrderVersion,
} from "./schema.ts";
import { readItems } from "./stock.ts";
import type { OrderStore } from "./store.ts";
import type { Parcel } from "./supplier.ts";

/** An order is still worth sending while at least this much of it is. */
const STILL = 0.8;

export const ordersOf = (context: Pick<Context, "orders">): OrderStore =>
  kept(context.orders, "Orders are");

export async function orderOf(context: Pick<Context, "orders">, id: string): Promise<Order> {
  const order = await ordersOf(context).get(id);
  if (order === undefined) {
    throw new CommandError("not_found", `There is no order called ${id}.`);
  }
  return order;
}

export async function setupOf({ repoDir }: Pick<Context, "repoDir">): Promise<OrdersFile> {
  const { people } = parseAccess(await readAccessFile(repoDir));
  return ordersSetup(
    repoDir,
    people.map(({ email }) => email),
  );
}

const refused = (message: string): CommandError => new CommandError("conflict", message);

/** The product as it stands, or why it can't be ordered. */
export async function itemOf(context: Context, setup: OrdersFile, sku: string): Promise<Item> {
  if (!Object.hasOwn(setup.products, sku)) {
    throw refused(`${sku} is no longer in orders.yaml.`);
  }
  const [item] = await readItems(context, setup, [sku]);
  if (item === undefined) {
    throw refused(`The model has no stock of ${sku}.`);
  }
  return item;
}

/** What the order says that is no longer so. */
function outdated(order: Order, version: OrderVersion, item: Item, setup: OrdersFile) {
  const { price, supplier, quantity, needed } = version;
  if (item.supplier !== supplier) {
    return `${order.sku} now comes from ${setup.suppliers[item.supplier]?.name ?? item.supplier}.`;
  }
  if (item.price !== price) {
    const { currency } = order;
    return `The price went from ${money(price, currency)} to ${money(item.price, currency)}.`;
  }
  const now = Math.max(0, Math.ceil(neededOf(item, setup)));
  return needed > 0 && now < STILL * needed
    ? `It isn't needed as much. ${count(now)} would do now, and it was ${count(needed)} when these ${count(quantity)} were written down.`
    : undefined;
}

/** Another order for the same product that went out and hasn't been checked. */
async function comingToo(context: Context, { id, sku }: Order): Promise<string | undefined> {
  const others = await ordersOf(context).list(sku);
  const other = others.find((each) => each.id !== id && isComing(each, context.now()));
  return other && `Another order for ${sku} is on its way: ${other.id}.`;
}

/** Where it goes, and for whom to forward it when that is the buyer. */
function routeOf({ send_to: to, suppliers }: OrdersFile, { supplier }: OrderVersion) {
  const email = suppliers[supplier]?.email;
  return to === TO_SUPPLIERS ? { to: email ?? "", forward: null } : { to, forward: email ?? "" };
}

export interface Ready {
  readonly version: OrderVersion;
  readonly cost: number;
  readonly parcel: Omit<Parcel, "from">;
  /** The order in words, for whoever is asked to agree. */
  readonly words: string;
  /** What a yes is for. Sales that go on meanwhile don't change it. */
  readonly target: string;
}

export const costOf = ({ quantity, price }: OrderVersion): number =>
  Math.round(quantity * price * 100) / 100;

function wordsOf(order: Order, version: OrderVersion, first: string): string {
  const { quantity, by, note } = version;
  const { suggested } = order;
  return [
    first,
    quantity === suggested.quantity
      ? `Dipper suggested ${count(quantity)}.`
      : `${by ?? "Dipper"} changed it from the ${count(suggested.quantity)} Dipper suggested.`,
    ...(note === "" ? [] : [`${by ?? "Dipper"} says: ${note}`]),
    `When it was suggested: ${suggested.why}`,
  ].join("\n");
}

/** The order as it would go out, or a refusal that says what is in the way. */
export async function readyToSend(context: Context, order: Order, which: number): Promise<Ready> {
  const version = newestOf(order);
  if (version.version !== which) {
    throw refused(`${order.id} was changed after someone asked to send it. Send it again.`);
  }
  const { quantity, price, supplier } = version;
  if (quantity === 0) {
    throw refused(`Someone decided against ${order.id}.`);
  }
  const setup = await setupOf(context);
  const item = await itemOf(context, setup, order.sku);
  const why = outdated(order, version, item, setup) ?? (await comingToo(context, order));
  if (why !== undefined) {
    throw refused(`${why} Look at the order again before it goes.`);
  }
  const { currency, id, sku, title } = order;
  const { to, forward } = routeOf(setup, version);
  const name = setup.suppliers[supplier]?.name ?? supplier;
  const cost = costOf(version);
  const what = `${count(quantity)} of ${title} (${sku}) at ${money(price, currency)} each, ${money(cost, currency)} in all`;
  const how = forward === null ? `by email to ${to}` : `by email to ${to}, who forwards it`;
  const about = JSON.stringify([id, which, to, forward, name]);
  return {
    ...{ version, cost },
    parcel: {
      ...{ to, forward, order: id, supplier: name, words: `We would like to order ${what}.` },
      lines: [
        { order: id, sku, product: title, quantity, unit_price: price, total: cost, currency },
      ],
    },
    words: wordsOf(order, version, `Order ${what}, from ${name}. It goes ${how}.`),
    target: createHash("sha256").update(about).digest("hex").slice(0, 16),
  };
}
