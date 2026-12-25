// The two pieces of work an order is (concept/reordering.md). Sending it is a change, which the
// rules decide about and which happens once. Around that is the order's own run: it asks whoever
// may agree, notes that the order went, waits until it should have arrived, and says how it turned
// out.
import Type, { type Static } from "typebox";
import { Value } from "typebox/value";
import { findPerson, hasRole } from "../access/access.ts";
import { readAccessFile } from "../access/file.ts";
import type { Context } from "../command.ts";
import { addDays, daysBetween, todayIn } from "../dates/calendar.ts";
import { MailRefused } from "../email.ts";
import { CommandError } from "../errors.ts";
import { emailRequest } from "../inbox/notify.ts";
import { kept } from "../kept.ts";
import { isOver, type Question } from "../kernel/schema.ts";
import { defineTask, Later, Refused, type Answer, type Call, type Task } from "../kernel/types.ts";
import { mayAgree } from "../kernel/weigh.ts";
import { strict } from "../strict.ts";
import { peopleOf } from "../tasks/open.ts";
import { askOf, orderThread, quiet, tellOf } from "./notice.ts";
import { outcomeOf } from "./plan.ts";
import { costOf, itemOf, orderOf, ordersOf, readyToSend, setupOf, type Ready } from "./ready.ts";
import { newestOf, type Order, type OrderVersion } from "./schema.ts";
import { soldOf } from "./stock.ts";
import { byEmail, type Sends } from "./supplier.ts";

export const ORDER_TASK = "command:order.life";
const SEND_TASK = "command:order.send";

const DAY = 86_400_000;
/** How soon to read again what couldn't be read. */
const SOON = 60_000;
/** Days to go on trying to check an order whose numbers can't be read. */
const PATIENCE = 7;

const OrderWork = Type.Object({ order: Type.String(), version: Type.Integer() }, strict);
type OrderWork = Static<typeof OrderWork>;

export interface OrderParts {
  /** The person's context as they are now. */
  readonly contextOf: (person: string) => Promise<Context>;
}

/** Where work that sends an order came from, in the kernel's log. */
export const originOf = (order: string): string => `order:${order}`;

/** Saves what `change` makes of the order as it is now, or undefined when it makes nothing of it. */
async function keep(
  context: Pick<Context, "orders">,
  id: string,
  change: (order: Order) => Omit<Order, "revision"> | undefined,
): Promise<Order | undefined> {
  for (;;) {
    const order = await orderOf(context, id);
    const made = change(order);
    if (made === undefined) {
      return undefined;
    }
    const saved = { ...made, revision: order.revision + 1 };
    if (await ordersOf(context).save(saved)) {
      return saved;
    }
  }
}

type Out = NonNullable<Order["out"]>;

/** Notes how far this version got, unless the order has moved on. */
const noted = async (context: Context, { order, version }: OrderWork, to: Partial<Out> | null) =>
  keep(context, order, (row) =>
    row.out?.version === version ? { ...row, out: to && { ...row.out, ...to } } : undefined,
  );

/** The order as it would go now. A read that didn't work is tried again, and a no is a no. */
async function readyNow(context: Context, { order, version }: OrderWork): Promise<Ready> {
  try {
    return await readyToSend(context, await orderOf(context, order), version);
  } catch (error) {
    if (error instanceof CommandError) {
      throw error.code === "upstream"
        ? new Later("Stock and sales couldn't be read.", SOON)
        : new Refused(error.message);
    }
    throw error;
  }
}

const SENT = { sent: true } as const;

async function send(context: Context, sends: Sends, work: OrderWork, target: string | null) {
  const { parcel, target: now } = await readyNow(context, work);
  if (target !== null && target !== now) {
    throw new Refused("The order changed after it was agreed to. Send it again.");
  }
  if ((await noted(context, work, { state: "sending" })) === undefined) {
    throw new Refused("The order changed as it was about to go. Send it again.");
  }
  try {
    await sends({ ...parcel, from: context.person.email });
  } catch (error) {
    if (error instanceof MailRefused) {
      await noted(context, work, { state: "asked" });
      throw new Refused(error.message);
    }
    throw error;
  }
  await noted(context, work, { state: "sent", at: context.now().toISOString() });
}

/** Sending one version of an order. What it is and costs is what the rules look at. */
function sendTask({ contextOf }: OrderParts): Task {
  return defineTask({
    name: SEND_TASK,
    input: OrderWork,
    output: Type.Object({ sent: Type.Literal(true) }),
    changes: () => true,
    barred: async (_work, id) => {
      const { person, repoDir } = await contextOf(id);
      const now = findPerson(await readAccessFile(repoDir), person.email);
      return hasRole(now, "editor") ? undefined : "Only an editor can send an order.";
    },
    look: async (work, person) => {
      const { words, target } = await readyNow(await contextOf(person), work);
      return { words, target };
    },
    act: async (work, person) => {
      const order = await orderOf(await contextOf(person), work.order);
      const version = newestOf(order);
      const { quantity, supplier, by } = version;
      return {
        facts: { cost: costOf(version), quantity, supplier, sku: order.sku },
        ...{ once: order.id, touches: [`stock:${order.sku}`] },
        authors: by === null ? [] : [by],
      };
    },
    run: async (work, { person, target }) => {
      const context = await contextOf(person);
      if (context.inboxMail === undefined) {
        throw new Refused("This Dipper has no email set up, so the order can't go.");
      }
      await send(context, byEmail(context.inboxMail), work, target);
      return { result: SENT, outcome: "It was sent." };
    },
  });
}

const Memo = Type.Object({
  /** The question whose people were told, or null when none was asked. */
  asked: Type.Union([Type.String(), Type.Null()]),
  /** The run may have sent it, and its person was told so. */
  unsure: Type.Boolean(),
  /** How to end, saved first so that telling its person again changes nothing. */
  ending: Type.Union([Type.Null(), Type.Object({ sent: Type.Boolean(), words: Type.String() })]),
});
type Memo = Static<typeof Memo>;

const FRESH: Memo = { asked: null, unsure: false, ending: null };

/** One look at an order that someone asked to send. */
interface Turn {
  readonly context: Context;
  readonly work: OrderWork;
  readonly order: Order;
  readonly call: Call;
  readonly memo: Memo;
}

type Child = Call["runs"][number];

/** Tells whoever sent it. `about` names what is said, so that saying it twice says it once. */
async function tell({ context, order, call }: Turn, about: string, text: string): Promise<void> {
  await tellOf(kept(context.inbox, "Messages are"), order, call.person, {
    ...{ id: `${call.id}:${about}`, at: call.now.toISOString(), text },
  });
}

/** Everyone who may agree to it now. */
async function whoMayAgree(
  { context, call }: Turn,
  { id }: Child,
  { by }: Question,
): Promise<string[]> {
  if (by === undefined) {
    return [call.person];
  }
  const run = await kept(context.work, "Work that waits is").read(id);
  return [...(await peopleOf(context.repoDir))].flatMap(([person, found]) =>
    run !== undefined && mayAgree(run, by, person, found) ? [person] : [],
  );
}

/** Puts it to whoever may agree, once for each question. */
async function ask(turn: Turn, child: Child, asks: Question): Promise<Answer> {
  const { context, work, order, call, memo } = turn;
  if (memo.asked === asks.seen) {
    return { wait: { runs: true } };
  }
  const inbox = kept(context.inbox, "Messages are");
  await quiet(inbox, order);
  const told = await whoMayAgree(turn, child, asks);
  await noted(context, work, { told });
  const at = call.now.toISOString();
  for (const person of told) {
    await askOf(inbox, order, person, { run: child.id, asks, at, from: call.person });
    if (person !== call.person) {
      await emailRequest(context, orderThread(order, person), person);
    }
  }
  if (told.length === 0) {
    const why = `Nobody can agree to this order. ${asks.because ?? ""} An admin can change the rules, or put someone else in the group. Then change the order and send it again.`;
    await tell(turn, `nobody:${asks.seen}`, why);
  }
  return { wait: { runs: true }, memo: { ...memo, asked: asks.seen } };
}

const wentOut = ({ versions }: Order, { version }: OrderWork): OrderVersion | undefined =>
  versions.find((each) => each.version === version);

/** The days whose sales say whether the forecast held: from when it went to when it was due. */
function daysOf({ context, work, order }: Turn): [string, string] {
  const from = todayIn(context.timezone, new Date(order.out?.at ?? order.suggested.at));
  return [from, addDays(from, Math.max(1, wentOut(order, work)?.lead_days ?? 1) - 1)];
}

/** Once it should be here: what sold meanwhile, and what is in stock. */
async function check(turn: Turn): Promise<Answer> {
  const { context, order, call, memo } = turn;
  const days = daysOf(turn);
  const over = daysBetween(days[1], todayIn(context.timezone, call.now));
  if (over < 1) {
    return { wait: { until: new Date(call.now.getTime() + (1 - over) * DAY) } };
  }
  try {
    const setup = await setupOf(context);
    const [item, sold] = await Promise.all([
      itemOf(context, setup, order.sku),
      soldOf(context, setup, [order.sku], days),
    ]);
    const { onHand } = item;
    const outcome = outcomeOf(order, { sold: sold.get(order.sku) ?? 0, onHand, at: call.now });
    await keep(context, order.id, (row) => ({ ...row, outcome }));
    const ending = { sent: true, words: outcome.words };
    return { wait: { until: call.now }, memo: { ...memo, ending } };
  } catch (error) {
    if (!(error instanceof CommandError)) {
      throw error;
    }
    if (over < PATIENCE) {
      return { wait: { until: new Date(call.now.getTime() + DAY) } };
    }
    const words = `The order should be here by now, but I couldn't check how it turned out. ${error.message}`;
    return { wait: { until: call.now }, memo: { ...memo, ending: { sent: true, words } } };
  }
}

/** It went. Its person hears so once, and then it waits until the order should be here. */
async function went(turn: Turn): Promise<Answer> {
  const { context, work, order } = turn;
  if (order.out?.state !== "sent") {
    await noted(context, work, { state: "sent" });
  }
  const quantity = wentOut(order, work)?.quantity ?? 0;
  const [, last] = daysOf(turn);
  await tell(
    turn,
    "sent",
    `The order for ${String(quantity)} of ${order.title} was sent. I'll look at how it turned out after ${last}.`,
  );
  return check(turn);
}

/** Says why it didn't go, and lets the order be changed and sent again. */
async function stayed(turn: Turn, child: Child): Promise<Answer> {
  const words = `The order wasn't sent. ${child.error ?? "It was stopped."}`;
  await noted(turn.context, turn.work, null);
  const ending = { sent: false, words };
  return { wait: { until: turn.call.now }, memo: { ...turn.memo, ending } };
}

async function unsure(turn: Turn): Promise<Answer> {
  const { memo } = turn;
  if (!memo.unsure) {
    const why =
      "The order may or may not have been sent. Ask whoever it goes to, then say which on the order's page. Dipper won't send it again by itself.";
    await tell(turn, "unsure", why);
  }
  return { wait: { runs: true }, memo: { ...memo, unsure: true } };
}

/** What comes next, from how the sending stands. */
async function next(turn: Turn, child: Child): Promise<Answer> {
  if (child.asks !== null) {
    return ask(turn, child, child.asks);
  }
  await quiet(kept(turn.context.inbox, "Messages are"), turn.order);
  if (child.state === "unknown") {
    return unsure(turn);
  }
  if (!isOver(child)) {
    return { wait: { runs: true } };
  }
  return child.state === "done" ? went(turn) : stayed(turn, child);
}

function lifeTask({ contextOf }: OrderParts): Task {
  return defineTask({
    name: ORDER_TASK,
    input: OrderWork,
    output: Type.Object({ sent: Type.Boolean(), words: Type.String() }),
    // Sending it asks for itself.
    changes: () => false,
    barred: async () => Promise.resolve(undefined),
    look: async ({ order, version }) =>
      Promise.resolve({ words: `Send the order ${order}`, target: String(version) }),
    run: async (work, call) => {
      const context = await contextOf(call.person);
      const order = await orderOf(context, work.order);
      const memo = Value.Check(Memo, call.memo) ? call.memo : FRESH;
      const turn = { context, work, order, call, memo };
      const [child] = call.runs;
      if (memo.ending !== null) {
        const { sent, words } = memo.ending;
        await tell(turn, "end", words);
        return { result: memo.ending, outcome: sent ? "It was sent." : "It wasn't sent." };
      }
      return child === undefined
        ? {
            wait: { runs: true },
            start: [
              { step: "send", task: SEND_TASK, input: work, allowed: "They asked to send it." },
            ],
            memo,
          }
        : next(turn, child);
    },
  });
}

/** What it takes to send orders and see how they turn out. */
export const orderTasks = (parts: OrderParts): Task[] => [lifeTask(parts), sendTask(parts)];
