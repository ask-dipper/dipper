// A made-up company to run the loop in: Max buys the ads, Fay approves big changes, Dipper works for them.
import { fakeAds, type FakeAds, type Line } from "../../connectors/ads/fake.ts";
import { fakeSales } from "../../connectors/sales/fake.ts";
import type { Db } from "../../kernel/db.ts";
import { draft, kernel, publish, type Kernel } from "../../kernel/kernel.ts";
import { savePerson } from "../../kernel/store.ts";
import type { Caller } from "../../kernel/types.ts";
import { routine } from "../../layers/routine.ts";
import { rules, saveRules } from "../../layers/rules.ts";
import { workflow } from "../../layers/workflow.ts";
import { message } from "../../tasks/message.ts";
import { changes, DAY } from "./changes.ts";
import { adRules, everyMonday, stopTest, testAds, undoCut, watchAds } from "./flows.ts";
import { adTests } from "./tests.ts";

export { DAY };
export const MAX: Caller = { person: "max", via: "person" };
export const FAY: Caller = { person: "fay", via: "person" };

export const REGIONS = [
  ["California", 12], ["Texas", 11], ["Florida", 8], ["New York", 7], ["Illinois", 5], ["Pennsylvania", 5], ["Ohio", 5], ["Georgia", 4],
  ["Michigan", 4], ["Virginia", 4], ["Washington", 4], ["Arizona", 3], ["Tennessee", 3], ["Indiana", 3], ["Missouri", 3], ["Maryland", 3],
  ["Wisconsin", 3], ["Colorado", 3], ["Minnesota", 3], ["Oregon", 2], ["Kentucky", 2], ["Oklahoma", 2], ["Utah", 2], ["Iowa", 1],
].map(([name, size]) => ({ name: String(name), size: Number(size) }));

export const LINES: readonly Line[] = [
  // The platform hardly takes credit for these, though they bring in most.
  { id: "prospect", name: "Prospecting", budget: 6000, demand: 9000, brings: 4.5, claims: 1.4 },
  { id: "similar", name: "Similar people", budget: 3000, demand: 5000, brings: 4.5, claims: 1.1 },
  // People already looking for the shop. They would have come anyway.
  { id: "brand", name: "Our name", budget: 5000, demand: 5000, brings: 0.2, claims: 11 },
  { id: "brand-shop", name: "Our name, shopping", budget: 2500, demand: 2500, brings: 0.2, claims: 24 },
  { id: "video", name: "Videos", budget: 900, demand: 2000, brings: 1, claims: null },
  { id: "partners", name: "Partners", budget: null, demand: 1200, brings: 0.5, claims: 25 },
  { id: "new", name: "Something new", budget: 400, demand: 400, brings: 1, claims: 2 },
];
export const JOBS = { prospect: "New customers", similar: "New customers", brand: "Our own name", "brand-shop": "Our own name", video: "Getting known", partners: "Partners" };

export type World = Kernel & { readonly ads: FakeAds; readonly mail: { person: string; title: string; body: string }[]; readonly pass: (ms: number) => void };

export async function world(
  db: Db,
  { at = new Date("2026-03-09T11:59:59Z"), lines = LINES, base = 60_000, market }: { at?: Date; lines?: readonly Line[]; base?: number; market?: (day: number) => number } = {},
): Promise<World> {
  let now = at;
  const start = new Date(Math.floor(at.getTime() / DAY) * DAY);
  const ads = fakeAds(start, () => now, lines, REGIONS);
  const sales = fakeSales(start, { base, regions: REGIONS, brought: ads.brought, market });
  const mail: World["mail"] = [];
  const k = await kernel(
    db, [workflow, routine, saveRules, ...changes(ads), ...adTests(ads, sales), message(db, (title, body, person) => mail.push({ person, title, body }))],
    { now: () => now, rules },
  );
  await savePerson(db, { id: "max", name: "Max", can: ["ads.read", "ads.write"] });
  await savePerson(db, { id: "fay", name: "Fay", can: ["ads.approve", "rules.write"] });
  const saved: [string, string, unknown][] = [
    ["workflow", "watch-ads", watchAds], ["workflow", "test-ads", testAds], ["workflow", "stop-test", stopTest], ["workflow", "undo-cut", undoCut],
    ["routine", "watch-ads", everyMonday("America/New_York")], ["rules", "ads.change", adRules], ["ad-jobs", "jobs", JOBS],
  ];
  for (const [kind, name, body] of saved) await publish(k, kind, name, await draft(k, "fay", { kind, name, body }));
  return Object.assign(k, { ads, mail, pass: (ms: number) => { now = new Date(now.getTime() + ms); } });
}
