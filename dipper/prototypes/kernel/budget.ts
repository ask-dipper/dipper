// The ad budget loop, as a story: node budget.ts
import { folder } from "./kernel/db.ts";
import { answer, questions, settle, start } from "./kernel/kernel.ts";
import { DAY, MAX, world } from "./business/budget/world.ts";

const say = (...lines: string[]): void => console.log(lines.join("\n"));
const chapter = (title: string): void => say("", `═══ ${title} ═══`);
const indent = (text: string): string => text.split("\n").map((line) => `   ${line}`).join("\n");

// The second week is a sale, so everything sells a fifth more. A plain before and after would call every move a success.
const k = await world(folder(), { market: (day) => (day >= 1 ? 1.2 : 1) });
let read = 0;
async function go(): Promise<void> {
  await settle(k);
  for (const { title, body } of k.mail.slice(read)) say("", `✉  To Max: ${title}`, indent(body));
  read = k.mail.length;
}
const budgets = (): void => say("", `Budgets now: ${["retarget", "hoodies", "video", "gifts"].map((id) => `${id} $${k.ads.budget(id).toLocaleString("en-US")}`).join(", ")}`);
async function inbox(): Promise<void> {
  const open = await questions(k, "max");
  say("", `Max's Inbox: ${open.length === 0 ? "nothing to answer" : ""}`);
  for (const { question } of open) say(indent(`${question?.words ?? ""}\nWhy you: ${question?.because ?? "it is yours"}`));
}
async function yes(): Promise<void> {
  const [run] = await questions(k, "max");
  say("", "Max says yes.");
  await answer(k, MAX, run?.id ?? "", { yes: true, seen: run?.question?.seen ?? "" });
  await go();
}

chapter("Monday, 8:00. Dipper looks at last week");
await start(k, { person: "max", via: "clock" }, { id: "watch", task: "routine.run", input: { name: "watch-ads" }, origin: "routine:watch-ads" });
await settle(k);
k.pass(1000);
await go();
await inbox();

chapter("Max doesn't see it in time, so the question lapses");
k.pass(DAY - 1000);
await go();
k.pass(1000);
await go();

chapter("Tuesday. It is asked afresh, but someone changes a budget by hand first");
await inbox();
k.ads.byHand("video", 2800);
await yes();
k.ads.byHand("video", 3000);
say("", "It was a mistake, and they put it back.");
budgets();

chapter("Wednesday. The platform refuses the second half");
k.pass(DAY);
await go();
k.ads.before = (id) => { if (id === "gifts") throw new Error("The platform timed out."); };
await yes();
budgets();
say("", "Half of it is done. Dipper tries again by itself, and this time it goes through.");
k.ads.before = () => undefined;
k.pass(2000);
await go();
budgets();

chapter("The next week. Did they work?");
for (let day = 0; day < 8; day += 1) { k.pass(DAY); await settle(k); }
await go();
await inbox();
await yes();
budgets();

chapter("What the kernel remembers about each move");
for (const run of await k.db.query("SELECT * FROM run WHERE task = 'budget.move' ORDER BY seq")) {
  const facts = run["facts"] as { from: string; to: string; amount: number; kind: string } | null;
  say(`${String(run["state"]).padEnd(8)} ${facts === null ? "never began" : `${facts.kind} $${String(facts.amount)} from ${facts.from} to ${facts.to}`}${run["agreed"] === null ? "" : `, agreed by ${String(run["agreed"])}`}`,
    indent(String(run["error"] ?? run["because"] ?? (run["question"] as { because: string }).because)));
}
await k.db.close();
