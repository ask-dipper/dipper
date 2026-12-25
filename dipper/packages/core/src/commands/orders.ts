// order.*: reordering stock (concept/reordering.md). Dipper notices what runs low and writes an
// order down, an editor changes it and sends it, someone else agrees, and Dipper checks later how
// it turned out.
import { randomUUID } from "node:crypto";
import Type from "typebox";
import { Value } from "typebox/value";
import { stringify } from "yaml";
import { parseAccess } from "../access/access.ts";
import { readAccessFile } from "../access/file.ts";
import { personOf } from "../access/person.ts";
import { defineCommand, type Command, type Context } from "../command.ts";
import { todayIn } from "../dates/calendar.ts";
import { CommandError, ifRefused } from "../errors.ts";
import { kept } from "../kept.ts";
import { runId, start, stopFrom } from "../kernel/runs.ts";
import { isOver } from "../kernel/schema.ts";
import { changeRepoFile } from "../model/change-repo.ts";
import { ORDERS_FILE, ordersProblems } from "../orders/file.ts";
import { quiet, tellOf } from "../orders/notice.ts";
import { count, isLow, isSpoken, money, neededOf, suggestion } from "../orders/plan.ts";
import { costOf, itemOf, orderOf, ordersOf, readyToSend, setupOf } from "../orders/ready.ts";
import {
  newestOf,
  OrderRow,
  OrdersFile,
  OrderView,
  type Order,
  type OrderVersion,
} from "../orders/schema.ts";
import { readItems } from "../orders/stock.ts";
import { ORDER_TASK, originOf, orderTasks } from "../orders/task.ts";
import { rowOf, viewOf } from "../orders/view.ts";
import { NOTHING, strict } from "../strict.ts";
import { callerOf, openWork, refusing } from "../tasks/open.ts";
import { FOR_DEVELOPERS } from "./roles.ts";

const OrderId = Type.String({ description: "The order's id, as order.list gives it." });
const EDITORS = { role: "editor", mcp: "analyst" } as const;

const conflict = (message: string): CommandError => new CommandError("conflict", message);

/** The set-up when there is one that can be read, for what only shows orders. */
const setupIfAny = async (context: Context): Promise<OrdersFile | undefined> =>
  setupOf(context).catch(ifRefused(undefined, "not_found", "conflict"));

const shown = async (context: Context, order: Order): Promise<OrderView> =>
  viewOf(context, order, await setupIfAny(context));

const orderList = defineCommand({
  name: "order.list",
  description:
    "Lists orders to suppliers, newest first, and how each stands: written down and open, waiting for a yes, sent, or checked against what sold. setUp is false until a developer says where stock and sales are.",
  input: NOTHING,
  output: Type.Object({ setUp: Type.Boolean(), orders: Type.Array(OrderRow) }),
  effects: "read",
  ...EDITORS,
  run: async (_input, context) => {
    const setup = await setupIfAny(context);
    const orders = await ordersOf(context).list();
    return {
      result: { setUp: setup !== undefined, orders: orders.map((order) => rowOf(order, setup)) },
    };
  },
});

const orderGet = defineCommand({
  name: "order.get",
  description:
    "Returns one order: what Dipper suggested and why, every version with who changed it, who has to agree and because of which rule, how it went out, and how it turned out.",
  input: Type.Object({ order: OrderId }, strict),
  output: OrderView,
  effects: "read",
  ...EDITORS,
  run: async ({ order }, context) => ({
    result: await shown(context, await orderOf(context, order)),
  }),
});

function lineFor({ title, sku, suggested, versions, currency }: Order): string {
  const cost = versions[0] === undefined ? 0 : costOf(versions[0]);
  return `${title} (${sku}): ${suggested.why} I suggest ${count(suggested.quantity)}, for ${money(cost, currency)}.`;
}

const orderSuggest = defineCommand({
  name: "order.suggest",
  description:
    "Looks at stock and at the last 28 days of sales, and writes down an order for each product that would run out before a new one could arrive. Nothing is sent. A product with an open order, one on its way, or one someone decided against in the last two weeks is left alone. The pace is a plain average, so it doesn't know a holiday is coming.",
  guidance:
    "Good as a routine each morning. Say what it found in its words, and that each order can be changed before anyone sends it.",
  input: NOTHING,
  output: Type.Object({
    orders: Type.Array(OrderRow, { description: "The new ones." }),
    summary: Type.String(),
  }),
  effects: "write",
  unasked: true,
  ...EDITORS,
  run: async (_input, context) => {
    const setup = await setupOf(context);
    const [now, store] = [context.now(), ordersOf(context)];
    const day = todayIn(context.timezone, now);
    const made: Order[] = [];
    for (const item of (await readItems(context, setup)).filter((each) => isLow(each, setup))) {
      if (!isSpoken(await store.list(item.sku), now)) {
        const order = suggestion(item, setup, { day, now });
        // False when someone else, or an earlier look today, wrote it down first.
        if (await store.save(order)) {
          made.push(order);
        }
      }
    }
    const summary = made.length === 0 ? "Nothing new to order." : made.map(lineFor).join("\n");
    return { result: { orders: made.map((order) => rowOf(order, setup)), summary } };
  },
});

/** The next version of an order: as many as its editor says, at today's price and lead time. */
async function versionAfter(
  context: Context,
  order: Order,
  { quantity, note }: { readonly quantity: number; readonly note: string },
): Promise<OrderVersion> {
  const before = newestOf(order);
  const said = { version: before.version + 1, quantity, note, by: personOf(context) };
  const at = context.now().toISOString();
  if (quantity === 0) {
    return { ...before, ...said, at };
  }
  const setup = await setupOf(context);
  const item = await itemOf(context, setup, order.sku);
  const { price, supplier, leadDays, pack } = item;
  if (quantity % pack !== 0) {
    throw new CommandError("invalid_input", `${order.sku} comes in packs of ${String(pack)}.`);
  }
  const needed = Math.max(0, Math.ceil(neededOf(item, setup)));
  return { ...said, price, supplier, lead_days: leadDays, needed, at };
}

/** Takes back a question about the version before, and tells whoever put it. */
async function withdraw(context: Context, order: Order): Promise<void> {
  const { out, id } = order;
  if (out === null) {
    return;
  }
  const me = personOf(context);
  await stopFrom(openWork(context, []), callerOf(context), originOf(id), "The order was changed.");
  const inbox = kept(context.inbox, "Messages are");
  await quiet(inbox, order);
  const run = await context.work?.read(out.run);
  if (run !== undefined && run.person !== me) {
    await tellOf(inbox, order, run.person, {
      ...{ id: `${out.run}:changed`, at: context.now().toISOString() },
      text: `${me} changed this order, so nobody is asked about it any more. Look at it, and send it again if it is right.`,
    });
  }
}

const orderChange = defineCommand({
  name: "order.change",
  description:
    "Writes a new version of an order that hasn't been sent, with your quantity, at today's price, supplier and lead time. 0 decides against it, and Dipper won't suggest that product again for two weeks. after is the version you looked at, so two people never overwrite each other. A yes to the version before no longer counts, and it has to be sent again.",
  guidance: "Read order.get first, and put the person's reason in note in their words.",
  input: Type.Object(
    {
      order: OrderId,
      after: Type.Integer({ minimum: 1, description: "The newest version you saw." }),
      quantity: Type.Integer({ minimum: 0, maximum: 10_000_000 }),
      note: Type.Optional(Type.String({ maxLength: 500 })),
    },
    strict,
  ),
  output: OrderView,
  effects: "write",
  unasked: true,
  ...EDITORS,
  run: async ({ order: id, after, quantity, note = "" }, context) => {
    const order = await orderOf(context, id);
    const { version, by } = newestOf(order);
    if (order.out !== null && order.out.state !== "asked") {
      throw conflict(`${id} has been sent, or may have been, so it can't change any more.`);
    }
    if (version !== after) {
      throw conflict(
        `${by ?? "Dipper"} changed it to version ${String(version)} since you looked. Read it again.`,
      );
    }
    const next = await versionAfter(context, order, { quantity, note });
    const { revision, versions } = order;
    const saved = { ...order, revision: revision + 1, versions: [...versions, next], out: null };
    if (!(await ordersOf(context).save(saved))) {
      throw conflict(`${id} changed as you saved. Read it again.`);
    }
    // Once it is saved nothing can go out from the version before, so this only stops the asking.
    await withdraw(context, order);
    return { result: await shown(context, saved) };
  },
});

/** Refuses an order that went, may have gone, or already waits for a yes. */
async function mustBeStill(context: Context, { id, out }: Order): Promise<void> {
  if (out === null) {
    return;
  }
  if (out.state !== "asked") {
    throw conflict(`${id} was sent, or may have been.`);
  }
  const run = await context.work?.read(out.run);
  if (run !== undefined && !isOver(run)) {
    throw conflict(`${id} already waits for a yes.`);
  }
}

const Sent = Type.Object(
  {
    order: OrderId,
    version: Type.Integer({
      ...{ minimum: 1, description: "The version you mean, which must be the newest." },
    }),
  },
  strict,
);

const orderSend = defineCommand({
  name: "order.send",
  description:
    "Asks for an order to go out, as its newest version stands. The company's rules decide what happens: it goes, it needs someone else's yes, or it may not go. Unless the rules say otherwise, an admin who didn't write the order has to agree. Stock, price, supplier and rules are read again just before it goes, and it never goes twice. Returns at once: order.get shows how it stands.",
  guidance:
    "Show the person the quantity, the cost and who has to agree first. If it waits, say who was asked. Never say it was sent until order.get says so.",
  input: Sent,
  output: OrderView,
  effects: "write",
  ...EDITORS,
  run: async ({ order: id, version }, context) => {
    const order = await orderOf(context, id);
    await mustBeStill(context, order);
    if (context.inboxMail === undefined) {
      throw new CommandError("not_set_up", "This Dipper has no email set up, so no order can go.");
    }
    await readyToSend(context, order, version);
    const key = `${id}.v${String(version)}.${randomUUID().slice(0, 8)}`;
    const at = context.now().toISOString();
    const out = { version, run: runId(key), at, state: "asked" as const, told: [] };
    const saved = { ...order, revision: order.revision + 1, out };
    if (!(await ordersOf(context).save(saved))) {
      throw conflict(`${id} changed as you sent it. Read it again.`);
    }
    const k = openWork(context, orderTasks({ contextOf: async () => Promise.resolve(context) }));
    await refusing(
      start(k, callerOf(context), {
        ...{ task: ORDER_TASK, input: { order: id, version }, key, origin: originOf(id) },
      }),
    );
    return { result: await shown(context, saved) };
  },
});

/** What sending an order would mean, in Dipper's own words, for the question before it. */
export async function orderSummary(context: Context, input: unknown): Promise<string | undefined> {
  if (!Value.Check(Sent, input)) {
    return undefined;
  }
  try {
    const { order, version } = input;
    return (await readyToSend(context, await orderOf(context, order), version)).words;
  } catch (error) {
    // The command then refuses it with the same words.
    if (error instanceof CommandError) {
      return error.message;
    }
    throw error;
  }
}

const orderSetupGet = defineCommand({
  name: "order.setup.get",
  description: `Returns ${ORDERS_FILE}: where stock and sales are in the model, each supplier with its lead time, what each product costs and comes from, and who gets the orders. Null until it is set up.`,
  input: NOTHING,
  output: Type.Object({ setup: Type.Union([OrdersFile, Type.Null()]) }),
  effects: "read",
  ...EDITORS,
  run: async (_input, context) => ({
    result: { setup: (await setupOf(context).catch(ifRefused(undefined, "not_found"))) ?? null },
  }),
});

const orderSetupPublish = defineCommand({
  name: "order.setup.publish",
  description: `Replaces ${ORDERS_FILE} and commits it as you, for developers. Name the members of the model that hold stock and sales by SKU, and list each product Dipper may suggest ordering. Start with orders going to the buyer, who forwards them, until you trust them.`,
  guidance:
    "Check with query.run that the stock and sales members give sensible numbers by SKU before you publish. Never guess a price, a lead time or a supplier's email: ask.",
  input: OrdersFile,
  output: Type.Object({ setup: OrdersFile }),
  effects: "write",
  ...FOR_DEVELOPERS,
  run: async (setup, context) => {
    const { people } = parseAccess(await readAccessFile(context.repoDir));
    const problems = ordersProblems(
      setup,
      people.map(({ email }) => email),
    );
    if (problems.length > 0) {
      throw new CommandError("invalid_input", problems.join(" "));
    }
    const [sku] = Object.keys(setup.products);
    // Reads one, so a member that is wrong is refused here and not on the first morning.
    if (sku !== undefined) {
      await readItems(context, setup, [sku]);
    }
    return {
      result: await changeRepoFile(context, ORDERS_FILE, () => ({
        text: stringify(setup),
        message: "Set up reordering",
        result: { setup },
      })),
    };
  },
});

export const orderCommands: readonly Command[] = [
  orderList,
  orderGet,
  orderSuggest,
  orderChange,
  orderSend,
  orderSetupGet,
  orderSetupPublish,
];
