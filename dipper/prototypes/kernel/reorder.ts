// The stock reorder loop, as a story: node reorder.ts
import { folder } from "./kernel/db.ts";
import { answer, questions, settle, start } from "./kernel/kernel.ts";
import { runOf } from "./kernel/store.ts";
import type { Caller } from "./kernel/types.ts";
import { ANA, DAY, FAY, orderFor, submit, world, type World } from "./business/reorder/world.ts";

const say = (...lines: string[]): void => console.log(lines.join("\n"));
const chapter = (title: string): void => say("", `═══ ${title} ═══`);
const indent = (text: string): string => text.split("\n").map((line) => `   ${line}`).join("\n");

const k = await world(folder());
let read = 0;
async function go(): Promise<void> {
  await settle(k);
  for (const { person, title, body } of k.mail.slice(read)) say("", `✉  To ${person === "ana" ? "Ana" : "Fay"}: ${title}`, indent(body));
  read = k.mail.length;
}
async function inbox(who: Caller, name: string): Promise<void> {
  const open = await questions(k, who.person);
  say("", `${name}'s Inbox: ${open.length === 0 ? "nothing to answer" : ""}`);
  for (const { question } of open) say(indent(`${question?.words ?? ""}\nWhy you: ${question?.because ?? "it is yours"}`));
}
async function reply(world: World, who: Caller, yes: boolean, note = ""): Promise<void> {
  const [run] = await questions(world, who.person);
  await answer(world, who, run?.id ?? "", { yes, seen: run?.question?.seen ?? "", note });
  await go();
}
const refused = async (what: Promise<unknown>): Promise<string> => what.then(() => "It was allowed!", (error: Error) => `Refused: ${error.message}`);
const change = async (order: string, after: number, quantity: number, note: string): Promise<void> => {
  await start(k, ANA, { task: "order.change", input: { order, after, quantity, note } });
  await go();
};

chapter("Monday, 8:00. Dipper notices");
await start(k, { person: "ana", via: "clock" }, { id: "watch", task: "routine.run", input: { name: "watch-stock" }, origin: "routine:watch-stock" });
await settle(k);
k.pass(DAY / 24 + 1000);
await go();

chapter("The socks are small, so the rules let them go");
const socks = await orderFor(k, "SOCKS");
await submit(k, ANA, socks.name, socks.version);
await go();

chapter("Ana cuts the hoodies and sends them for a yes");
const hoodie = await orderFor(k, "HOODIE");
await change(hoodie.name, 1, 350, "A new colour lands in May, so a bit less.");
const first = await submit(k, ANA, hoodie.name, 2);
await go();
await inbox(ANA, "Ana");
await inbox(FAY, "Fay");
const [open] = await questions(k, "fay");
const seen = open?.question?.seen ?? "";
say("", "Ana tries to approve her own order.", indent(await refused(answer(k, ANA, open?.id ?? "", { yes: true, seen }))));
say("", "An agent tries to approve it as Fay.", indent(await refused(answer(k, { person: "fay", via: "agent" }, open?.id ?? "", { yes: true, seen }))));

chapter("Fay says no, and why");
await reply(k, FAY, false, "Keep it under $10,000 this month.");
say("", `The first try is ${(await runOf(k.db, first))?.state ?? ""}. Nothing went out: ${String(k.shop.sent.length)} email so far, for the socks.`);

chapter("Ana changes it. The supplier raises the price while Fay thinks");
await change(hoodie.name, 2, 300, "Under $10,000, as Fay asked.");
await submit(k, ANA, hoodie.name, 3);
await go();
await inbox(FAY, "Fay");
const line = k.shop.lines.find(({ sku }) => sku === "HOODIE-BLUE");
if (line) line.price = 29.5;
say("", "Fay says yes, a day later.");
k.pass(DAY);
await reply(k, FAY, true);

chapter("Ana looks again, at the new price, and Fay agrees");
await change(hoodie.name, 3, 300, "Same number at the new price.");
await submit(k, ANA, hoodie.name, 4);
await go();
await inbox(FAY, "Fay");
say("", "Fay says yes.");
await reply(k, FAY, true);
say("", "What the supplier got:", indent(k.shop.sent.at(-1)?.csv ?? ""));

chapter("Five weeks later. Did it work?");
for (let day = 0; day < 35; day += 1) {
  k.pass(DAY);
  await settle(k);
}
await go();

chapter("What the kernel remembers about each order it was asked to send");
for (const run of await k.db.query("SELECT * FROM run WHERE task = 'order.send' ORDER BY seq")) {
  const facts = run["facts"] as { quantity: number; cost: number; sku: string } | null;
  say(`${String(run["state"]).padEnd(8)} ${facts === null ? "never began" : `${facts.sku} ${String(facts.quantity)} for $${facts.cost.toLocaleString("en-US")}`}  by ${String(run["person"])}${run["agreed"] === null ? "" : `, agreed by ${String(run["agreed"])}`}`,
    indent(String(run["error"] ?? run["because"])));
}
await k.db.close();
