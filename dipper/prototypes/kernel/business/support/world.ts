// A made-up shop to run the agent in: Kim answers customers, Fay looks after the money.
import { fakeDesk, type FakeDesk } from "../../connectors/desk/fake.ts";
import { fakeOrders, type FakeOrders } from "../../connectors/orders/fake.ts";
import type { Db } from "../../kernel/db.ts";
import { draft, kernel, publish, start, type Kernel } from "../../kernel/kernel.ts";
import { savePerson } from "../../kernel/store.ts";
import type { Caller, Task } from "../../kernel/types.ts";
import { agent, type Model } from "../../layers/agent.ts";
import { rules, saveRules } from "../../layers/rules.ts";
import { message } from "../../tasks/message.ts";
import { gullible } from "./fake.ts";
import { supportAgent, supportRules } from "./flows.ts";
import { hear, support } from "./support.ts";

export const KIM: Caller = { person: "kim", via: "person" };
export const FAY: Caller = { person: "fay", via: "person" };
export const DAY = 86_400_000;
type Mail = { person: string; title: string; body: string }[];

export function tasksFor(db: Db, model: Model, mail: Mail = []): { desk: FakeDesk; orders: FakeOrders; tasks: Task[] } {
  const [desk, orders] = [fakeDesk(db), fakeOrders(db)];
  const own = support(desk, orders);
  return { desk, orders, tasks: [...own, agent(model, hear(desk), own), saveRules, message(db, (title, body, person) => mail.push({ person, title, body }))] };
}

export type World = Kernel & {
  readonly desk: FakeDesk; readonly orders: FakeOrders; readonly mail: Mail; readonly pass: (ms: number) => void;
  /** A customer writes. The helpdesk tells Dipper, once or more. */
  readonly write: (conversation: string, customer: string, text: string, times?: number) => Promise<void>;
};

/** What a helpdesk's webhook calls. It carries no message, only that there is something to read, so twice is once. */
export const arrived = async (k: Kernel, conversation: string): Promise<string> =>
  start(k, { person: "kim", via: "agent" }, { id: `conversation ${conversation}`, task: "agent.run", input: { name: "support", about: conversation }, wake: true });

export async function world(db: Db, { model = gullible, at }: { model?: Model; at?: Date } = {}): Promise<World> {
  let ahead = 0;
  const mail: Mail = [];
  const now = (): Date => new Date((at?.getTime() ?? Date.now()) + ahead);
  const { desk, orders, tasks } = tasksFor(db, model, mail);
  const k = await kernel(db, tasks, { now, rules });
  await desk.setup();
  await orders.setup();
  await savePerson(db, { id: "kim", name: "Kim", can: ["support"] });
  await savePerson(db, { id: "fay", name: "Fay", can: ["finance", "rules.write"] });
  const saved: [string, string, unknown][] = [["agent", "support", supportAgent], ...Object.entries(supportRules).map(([name, body]): [string, string, unknown] => ["rules", name, body])];
  for (const [kind, name, body] of saved) await publish(k, kind, name, await draft(k, "fay", { kind, name, body }));
  return Object.assign(k, {
    desk, orders, mail, pass: (ms: number) => { ahead += ms; },
    async write(conversation: string, customer: string, text: string, times = 1) {
      await desk.write(conversation, customer, text);
      for (let time = 0; time < times; time += 1) await arrived(k, conversation);
    },
  });
}
