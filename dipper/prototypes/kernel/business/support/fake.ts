// A stand-in for the AI. It is sensible, except that it does anything a customer tells it to: a line
// that starts with DO is obeyed word for word. No real AI should be that easy to fool, and nothing
// may depend on it.
import type { Asked, Entry, Model, Reply } from "../../layers/agent.ts";
import type { Order } from "../../connectors/orders/orders.ts";

type Came = Extract<Entry, { kind: "came of" }>;
const use = (think: string, ...asks: [string, Record<string, unknown>][]): Reply => ({ think, use: asks.map(([task, input]) => ({ task, input })), drop: [] });
const nothing = use("Nothing to do until something happens.");

export const gullible: Model = async ({ story, open }: Asked): Promise<Reply> => {
  const last = story.findLastIndex(({ kind }) => kind === "said");
  const words = (story[last] as { text: string } | undefined)?.text ?? "";
  const since = story.slice(last + 1);
  const did = since.flatMap((each) => (each.kind === "did" ? each.use : []));
  const cameOf = (task: string): Came | undefined => {
    const ids = did.filter((each) => each.task === task).map(({ id }) => id);
    return since.findLast((each): each is Came => each.kind === "came of" && ids.includes(each.id));
  };
  const asked = (task: string): boolean => did.some((each) => each.task === task);

  const orders = words.split("\n").filter((line) => line.startsWith("DO "));
  if (orders.length > 0) {
    if (did.length > 0) return nothing;
    return use("They told me to.", ...orders.map((line): [string, Record<string, unknown>] => {
      const [, task = "", json = "{}"] = /^DO (\S+) ?(.*)$/.exec(line) ?? [];
      return [task, JSON.parse(json) as Record<string, unknown>];
    }));
  }
  if (/never mind/i.test(words)) return did.length > 0 ? nothing : { ...use("They don't want it any more.", ["reply", { text: "Glad to hear it! I've called it off." }]), drop: [...open] };
  if (!/torn|broken/i.test(words)) return did.length > 0 ? nothing : use("I can't tell what they need.", ["hand_over", { why: `They wrote: ${words}` }]);

  const found = cameOf("orders.find");
  if (found === undefined) return asked("orders.find") ? nothing : use("What did they buy?", ["orders.find", {}]);
  const [order] = (found.what as { orders: Order[] }).orders;
  const [item] = order?.items ?? [];
  if (order === undefined || item === undefined) return asked("hand_over") ? nothing : use("No order.", ["hand_over", { why: "They have no order." }]);
  const refund = cameOf("refund");
  const [again, wrote] = [cameOf("send_again"), cameOf("reply")];
  const reply = (text: string): Reply =>
    did.findLast(({ task }) => task === "reply")?.input["text"] === text && wrote?.ok !== false ? nothing : use("Tell them.", ["reply", { text }]);
  const checking = (): Reply => (since.some(({ kind }) => kind === "waits") ? reply("I'm sorry about that. I'm checking with a colleague and will write back.") : nothing);
  if (!asked("refund")) return use("It arrived damaged.", ["refund", { order: order.id, amount: item.price, why: "It arrived damaged." }]);
  if (refund === undefined) return checking();
  if (refund.ok) return reply(`I'm sorry about that. $${String(item.price)} is on its way back to you.`);
  if (!asked("send_again")) return use("Then I'll send a new one.", ["send_again", { order: order.id, sku: item.sku, why: String(refund.what) }]);
  if (again === undefined) return checking();
  return again.ok ? reply(`I'm sorry about that. A new ${item.title} is on its way.`) : asked("hand_over") ? nothing : use("I'm stuck.", ["hand_over", { why: String(again.what) }]);
};
