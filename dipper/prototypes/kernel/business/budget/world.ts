// A made-up company to run the loop in: Max buys the ads, Fay approves big changes, Dipper works for them.
import { readAds } from "../../connectors/ads/ads.ts";
import { fakeAds, type FakeAds, type Line } from "../../connectors/ads/fake.ts";
import type { Db } from "../../kernel/db.ts";
import { draft, kernel, publish, start, type Kernel } from "../../kernel/kernel.ts";
import { savePerson } from "../../kernel/store.ts";
import type { Caller } from "../../kernel/types.ts";
import { routine } from "../../layers/routine.ts";
import { rules, saveRules } from "../../layers/rules.ts";
import { workflow } from "../../layers/workflow.ts";
import { message } from "../../tasks/message.ts";
import { everyMorning, moveBudget, moveRules, undoMove, watchAds } from "./flows.ts";
import { budget } from "./moves.ts";

export const MAX: Caller = { person: "max", via: "person" };
export const FAY: Caller = { person: "fay", via: "person" };
export const DAY = 86_400_000;

export const LINES: readonly Line[] = [
  { id: "retarget", name: "Retargeting", budget: 1500, demand: 1500, sales: (spend) => 1.2 * spend },
  { id: "hoodies", name: "Hoodies", budget: 1000, demand: 2000, sales: (spend) => 3.4 * spend },
  { id: "video", name: "Old video", budget: 3000, demand: 3000, sales: (spend) => 1.6 * spend },
  // It looks good on average, but nearly everyone it can reach has already been reached.
  { id: "gifts", name: "Gift guide", budget: 2500, demand: 4000, sales: (spend) => 2.9 * Math.min(spend, 2500) },
  { id: "brand", name: "Brand", budget: 800, demand: 600, sales: (spend) => 9 * spend },
  { id: "socks", name: "Socks", budget: 900, demand: 700, sales: (spend) => 4 * spend },
];

export type World = Kernel & { readonly ads: FakeAds; readonly mail: { person: string; title: string; body: string }[]; readonly pass: (ms: number) => void };

export async function world(
  db: Db, { at = new Date("2026-03-09T11:59:59Z"), lines = LINES, market, noise }: { at?: Date; lines?: readonly Line[]; market?: (day: number) => number; noise?: number } = {},
): Promise<World> {
  let now = at;
  const ads = fakeAds(new Date(Math.floor(at.getTime() / DAY) * DAY), () => now, lines, market, noise);
  const mail: World["mail"] = [];
  const k = await kernel(
    db, [workflow, routine, saveRules, readAds(ads), ...budget(ads), message(db, (title, body, person) => mail.push({ person, title, body }))],
    { now: () => now, rules },
  );
  await savePerson(db, { id: "max", name: "Max", can: ["ads.read", "ads.write"] });
  await savePerson(db, { id: "fay", name: "Fay", can: ["ads.approve", "finance", "rules.write"] });
  const saved: [string, string, unknown][] = [
    ["workflow", "watch-ads", watchAds], ["workflow", "move-budget", moveBudget], ["workflow", "undo-move", undoMove],
    ["routine", "watch-ads", everyMorning("America/New_York")], ["rules", "budget.move", moveRules],
  ];
  for (const [kind, name, body] of saved) await publish(k, kind, name, await draft(k, "fay", { kind, name, body }));
  return Object.assign(k, { ads, mail, pass: (ms: number) => { now = new Date(now.getTime() + ms); } });
}

export const submit = async (k: Kernel, caller: Caller, move: string, version: number): Promise<string> =>
  start(k, caller, { id: `move ${move} v${String(version)}`, task: "workflow.run", input: { name: "move-budget", input: { move, version } } });
