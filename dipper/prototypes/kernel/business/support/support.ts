// Answering customers. The AI picks the next step. These tasks decide what a step can be.
//
// Each is told by Dipper, not by the AI, which conversation it is for. Whose orders it may see
// follows from the address the helpdesk checked, whatever a message says.
import Type, { type Static } from "typebox";
import { Order, type Orders } from "../../connectors/orders/orders.ts";
import type { Desk } from "../../connectors/desk/desk.ts";
import { Refused, type Answer, type Call, type Task } from "../../kernel/types.ts";
import type { Heard } from "../../layers/agent.ts";

const DAY = 86_400_000;
const money = (value: number): string => value.toLocaleString("en-US", { style: "currency", currency: "USD" });

export const hear = (desk: Desk) => async (about: string): Promise<Heard> => {
  const { assigned, messages } = await desk.read(about);
  return { quiet: assigned, said: messages.map(({ id, by, text }) => ({ id, by, text, own: by === "us" })) };
};

async function theirs(desk: Desk, orders: Orders, conversation: string, id: string): Promise<{ order: Order; words: string }> {
  const { customer, messages } = await desk.read(conversation);
  const order = (await orders.of(customer)).find((each) => each.id === id);
  if (order === undefined) throw new Refused(`This customer has no order ${id}.`);
  return { order, words: messages.filter(({ by }) => by === "customer").at(-1)?.text ?? "" };
}

/** Someone else's words on one line, in quotes they can't close, so they can't pass for ours. */
const quoted = (text: string): string => {
  const line = text.replace(/[\s\p{C}\p{Z}]+/gu, " ").replace(/["“”„‟″]/g, "'").trim();
  return `"${line.length > 300 ? `${line.slice(0, 300)}…` : line}"`;
};

/** Starts the real change with what Dipper looked up, so a question shows facts and not the AI's claims. */
async function through(call: Call, make: () => Promise<{ task: string; input: unknown }>): Promise<Answer> {
  const [run] = call.runs;
  if (run === undefined) return { wait: { runs: true }, start: [{ step: "do", ...(await make()) }] };
  if (run.state === "done") return { result: await call.result(run.id, []) };
  if (["failed", "unknown", "stopped"].includes(run.state)) throw new Refused(run.error ?? run.state);
  return { wait: { runs: true } };
}
/** A sum in a reply that is on none of their orders or refunds. */
function strangeSum(text: string, orders: readonly Order[]): string | undefined {
  const known = orders.flatMap(({ total, refunded, items }) => [total, refunded, ...items.map(({ price }) => price)]);
  return [...text.matchAll(/\$\s?(\d[\d,]*(?:\.\d+)?)/g)].find(([, digits = ""]) => !known.includes(Number(digits.replaceAll(",", ""))))?.[0];
}
const Done = Type.Object({ done: Type.String() });

const Pinned = { conversation: Type.String(), order: Order, words: Type.String(), why: Type.String() };
const Give = Type.Object({ ...Pinned, amount: Type.Number() });
const Again = Type.Object({ ...Pinned, item: Type.Object({ sku: Type.String(), title: Type.String(), price: Type.Number() }) });
const said = ({ words, why }: { words: string; why: string }): string[] => [`The customer wrote: ${quoted(words)}`, `The AI's reason: ${quoted(why)}`];

export function support(desk: Desk, orders: Orders): Task[] {
  const find: Task = {
    name: "orders.find",
    about: "Lists this customer's orders, with what was paid and already refunded",
    input: Type.Object({ conversation: Type.String() }),
    output: Type.Object({ orders: Type.Array(Order) }),
    changes: false,
    needs: "support",
    run: async ({ conversation }: { conversation: string }) =>
      ({ result: { orders: [...(await orders.of((await desk.read(conversation)).customer))] } }),
  };
  const Refund = Type.Object({ conversation: Type.String(), order: Type.String(), amount: Type.Number({ exclusiveMinimum: 0, description: "Dollars" }), why: Type.String() });
  const refund: Task = {
    name: "refund",
    about: "Gives money back on one of this customer's orders. A person may be asked first",
    input: Refund,
    output: Done,
    changes: false, // The change is the run it starts.
    needs: "support",
    run: async ({ conversation, order: id, amount, why }: Static<typeof Refund>, call) =>
      through(call, async () => {
        const { order, words } = await theirs(desk, orders, conversation, id);
        const left = order.total - order.refunded;
        if (amount > left) throw new Refused(`Only ${money(left)} is left to refund on ${id}.`);
        return { task: "refund.give", input: { conversation, order, words, why, amount: Math.round(amount * 100) / 100 } };
      }),
  };
  const give: Task = {
    name: "refund.give",
    about: "Gives money back",
    input: Give,
    output: Done,
    changes: true,
    safeAgain: true, // The store takes the same ref once.
    needs: "support",
    askFor: DAY,
    touches: ({ order }: Static<typeof Give>) => [`order ${order.id}`],
    facts: ({ order, amount }: Static<typeof Give>) => ({ amount, customer: order.customer, order: order.id }),
    ask: ({ order, amount, ...rest }: Static<typeof Give>) =>
      [
        `Refund ${money(amount)} to ${order.customer} on ${order.id}: ${order.items.map(({ title }) => title).join(", ")}.`,
        `They paid ${money(order.total)}${order.refunded > 0 ? ` and already got ${money(order.refunded)} back` : ""}.`, ...said(rest),
      ].join("\n"),
    async run({ conversation, order, amount }: Static<typeof Give>, call) {
      const now = await theirs(desk, orders, conversation, order.id);
      // Seen on a second try, its own refund is already in there. The store's ref settles that one.
      if (now.order.refunded !== order.refunded && now.order.refunded !== order.refunded + amount) throw new Refused("Something else was refunded in the meantime. Look again.");
      await orders.refund(order.id, amount, call.id);
      return { result: { done: `${money(amount)} was refunded on ${order.id}.` } };
    },
  };
  const Resend = Type.Object({ conversation: Type.String(), order: Type.String(), sku: Type.String(), why: Type.String() });
  const resend: Task = {
    name: "send_again",
    about: "Sends one item of an order again for free. A person may be asked first",
    input: Resend,
    output: Done,
    changes: false,
    needs: "support",
    run: async ({ conversation, order: id, sku, why }: Static<typeof Resend>, call) =>
      through(call, async () => {
        const { order, words } = await theirs(desk, orders, conversation, id);
        const item = order.items.find((each) => each.sku === sku);
        if (item === undefined) throw new Refused(`${id} has no ${sku}.`);
        if (order.sent_again.includes(sku)) throw new Refused(`${sku} was already sent again.`);
        return { task: "send_again.do", input: { conversation, order, words, why, item } };
      }),
  };
  const again: Task = {
    name: "send_again.do",
    about: "Sends an item again",
    input: Again,
    output: Done,
    changes: true,
    safeAgain: true,
    needs: "support",
    askFor: DAY,
    once: ({ order, item }: Static<typeof Again>) => `${item.title} for ${order.id}`,
    touches: ({ order }: Static<typeof Again>) => [`order ${order.id}`],
    facts: ({ order, item }: Static<typeof Again>) => ({ amount: item.price, customer: order.customer, order: order.id }),
    ask: ({ order, item, ...rest }: Static<typeof Again>) =>
      [`Send ${item.title} (${money(item.price)}) to ${order.customer} again, for free, on ${order.id}.`, ...said(rest)].join("\n"),
    async run({ order, item }: Static<typeof Again>, call) {
      await orders.sendAgain(order.id, item.sku, call.id);
      return { result: { done: `A new ${item.title} is on its way.` } };
    },
  };
  const Say = Type.Object({ conversation: Type.String(), read: Type.String(), text: Type.String({ minLength: 1, maxLength: 2000 }) });
  const reply: Task = {
    name: "reply",
    about: "Writes to the customer. It can only name sums that are on their orders",
    input: Say,
    output: Done,
    changes: true,
    safeAgain: true, // The helpdesk takes the same ref once.
    needs: "support",
    askFor: DAY,
    touches: ({ conversation }: Static<typeof Say>) => [`conversation ${conversation}`],
    facts: ({ conversation }: Static<typeof Say>) => ({ conversation, replies: 1 }),
    ask: ({ conversation, text }: Static<typeof Say>) => `Send this reply in ${conversation}:\n${text}`,
    async run({ conversation, read, text }: Static<typeof Say>, call) {
      const { customer, assigned, messages } = await desk.read(conversation);
      if (assigned) throw new Refused("A person has taken this over.");
      if (messages.filter(({ by }) => by !== "us").at(-1)?.id !== read) throw new Refused("They wrote again in the meantime. Read that first.");
      const sum = strangeSum(text, await orders.of(customer));
      if (sum !== undefined) throw new Refused(`${sum} is on none of their orders or refunds, so it can't be promised.`);
      await desk.send(conversation, text, call.id);
      return { result: { done: "Sent." } };
    },
  };
  const Hand = Type.Object({
    about: Type.String(),
    why: Type.String({ description: "For the person who takes over" }),
    tell: Type.Optional(Type.String({ description: "For the customer. Always sent, so don't reply as well" })),
  });
  const HANDED = "Thanks for writing. A person on our team is looking at this now, and will write back to you.";
  const hand: Task = {
    name: "hand_over",
    about: "Gives the conversation to a person, for anything unusual, upset or unclear",
    input: Hand,
    output: Type.Object({ title: Type.String(), body: Type.String() }),
    changes: true,
    safeAgain: true,
    needs: "support",
    ask: () => undefined, // Less is done without a person, not more.
    async run({ about, why, tell = "" }: Static<typeof Hand>, call) {
      const { customer } = await desk.read(about);
      // Nobody is handed over in silence, whatever the AI forgot.
      const fine = tell.trim() !== "" && strangeSum(tell, await orders.of(customer)) === undefined;
      await desk.send(about, fine ? tell : HANDED, call.id);
      await desk.assign(about);
      const [told] = call.runs;
      if (told === undefined) return { wait: { runs: true }, start: [{ step: "tell", task: "message.send", input: { title: `${about} needs you`, body: why } }] };
      return ["ready", "running", "waiting"].includes(told.state) ? { wait: { runs: true } } : { result: { title: about, body: why } };
    },
  };
  return [find, refund, give, resend, again, reply, hand];
}
