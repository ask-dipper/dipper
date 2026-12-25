// The ad budget loop, as a story: node budget.ts
import { folder } from "./kernel/db.ts";
import { answer, questions, settle, start } from "./kernel/kernel.ts";
import { DAY, MAX, world } from "./business/budget/world.ts";

const say = (...lines: string[]): void => console.log(lines.join("\n"));
const chapter = (title: string): void => say("", `═══ ${title} ═══`);
const indent = (text: string): string => text.split("\n").map((line) => `   ${line}`).join("\n");

// A sale during the first test triples everything for four days. A plain before and after would call any ad a success.
const k = await world(folder(), { market: (day) => (day >= 12 && day < 16 ? 3 : 1) });
let read = 0;
async function go(): Promise<void> {
  await settle(k);
  for (const { title, body } of k.mail.slice(read)) say("", `✉  To Max: ${title}`, indent(body));
  read = k.mail.length;
}
const days = async (count: number): Promise<void> => {
  for (let day = 0; day < count; day += 1) { k.pass(DAY); await go(); }
};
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
function ads(): void {
  say("", "Ads now:");
  for (const id of ["prospect", "similar", "brand", "brand-shop"]) {
    const { budget, off } = k.ads.now(id);
    say(`   ${id.padEnd(11)} $${budget.toLocaleString("en-US")} a day${off.length === 0 ? "" : `, off in ${off.join(", ")}`}`);
  }
}

chapter("Monday, 8:00. Dipper looks for one thing worth finding out");
await start(k, { person: "max", via: "clock" }, { id: "watch", task: "routine.run", input: { name: "watch-ads" }, origin: "routine:watch-ads" });
await settle(k);
k.pass(1000);
await go();
await inbox();
await yes();
ads();

chapter("Three weeks later. It turns them back on, and says what they brought");
await days(22);
ads();
await inbox();

chapter("It looks every Monday, but waits for a clean month before the next test");
while ((await questions(k, "max")).length === 0) await days(1);
say("", `It is ${k.now().toISOString().slice(0, 10)}.`);
await inbox();
await yes();

chapter("Three weeks later. Now there is something to change");
await days(22);
await inbox();
await yes();
ads();

chapter("What the kernel remembers");
for (const run of await k.db.query("SELECT * FROM run WHERE task IN ('ads.change', 'test.end') ORDER BY seq")) {
  const { job, paused, cut } = run["facts"] as { job?: string; paused?: number; cut?: number };
  const change = Number(cut) > 0 ? `cut $${Number(cut).toLocaleString("en-US")} a day` : `paused $${Number(paused).toLocaleString("en-US")}`;
  const who = run["agreed"] === null ? "" : `, agreed by ${String(run["agreed"])}`;
  say(`${(run["ended"] as Date).toISOString().slice(0, 10)}  ${job === undefined ? "turned the ads back on" : `${job}: ${change}`}${who}`);
}
for (const { name, body } of await k.db.query("SELECT name, body FROM thing WHERE kind = 'ad-answer' ORDER BY name")) {
  const { verdict, each } = body as { verdict: string; each: number };
  say(`Found: ${String(name)} was ${verdict}. Each dollar brought $${each.toFixed(2)}`);
}
await k.db.close();
