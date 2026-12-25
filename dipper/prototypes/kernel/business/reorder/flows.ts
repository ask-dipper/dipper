// The two halves: Dipper notices and drafts each morning, and an order goes out and is checked.
import type { Routine } from "../../layers/routine.ts";
import type { Rules } from "../../layers/rules.ts";
import type { Workflow } from "../../layers/workflow.ts";

const some = { $from: "low.count", atLeast: 1 };

export const watchStock: Workflow = {
  title: "Watch stock",
  steps: [
    { id: "stock", task: "stock.read", input: {} },
    { id: "low", task: "reorder.suggest", input: { rows: { $from: "stock.rows" } } },
    { id: "drafts", task: "order.draft", when: some, input: { orders: { $from: "low.orders" } } },
    { id: "told", task: "message.send", when: some, input: { title: { $from: "low.title" }, body: { $from: "low.body" } } },
  ],
};

export const sendOrder: Workflow = {
  title: "Send an order and check it",
  tell: true,
  steps: [
    { id: "order", task: "order.read", input: { order: { $from: "input.order" }, version: { $from: "input.version" } } },
    { id: "send", task: "order.send", input: { $from: "order" } },
    { id: "sent", task: "order.sent", input: { order: { $from: "input.order" }, version: { $from: "input.version" } } },
    { id: "told", task: "message.send", input: { $from: "sent" } },
    { id: "check", task: "order.check", input: { order: { $from: "input.order" }, body: { $from: "order.body" }, sent_at: { $from: "send.sent_at" } } },
    { id: "learned", task: "message.send", input: { $from: "check" } },
  ],
};

export const everyMorning = (timezone: string): Routine => ({
  title: "Watch stock", weekly: { hour: 8, minute: 0, timezone }, workflow: "watch-stock", input: {},
});

export const orderRules: Rules = {
  rules: [
    { when: [{ fact: "cost", max: 2000 }, { fact: "cost", days: 7, max: 5000 }], then: "go" },
    { when: [{ fact: "cost", over: 10_000 }], then: { approve: ["finance"] } },
    { when: [{ fact: "quantity", over: 5000 }], then: "never" },
  ],
  otherwise: { approve: ["orders.approve"] },
};
