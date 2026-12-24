// A command reads an app as a hub's tab shows it: the hub's filters in place of the app's inputs.
import { beforeEach, expect, it } from "bun:test";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { DRIVER_APP } from "../test/driver-app.ts";
import { draftsRepo, salesCube, type DraftsRepo } from "../test/drafts-repo.ts";
import { inputsIn } from "./app-inputs.ts";
import { CommandError } from "../errors.ts";
import { findApp } from "../apps/files.ts";
import { runCommand } from "../registry.ts";

const fake = salesCube();
let repo: DraftsRepo;

/** The app takes a channel the hub's own filter doesn't offer. */
const APP = DRIVER_APP.replace(
  "inputs:\n",
  "inputs:\n  channel: { type: select, options: [Web, Store, Phone] }\n",
).replace(
  "dimensions: [orders.channel] }",
  "dimensions: [orders.channel], filters: [{ member: orders.channel, operator: equals, values: [$channel] }] }",
);
const HUB = `id: trade
title: Trade
apps: [{ app: sales, inputs: { period: range, shop: channel } }]
filters:
  shop: { type: select, options: [Web, Store], default: all }
  period:
    type: date_range
    label: Period
    default: { operator: in_last, count: 30, unit: day, completed: true, compare: previous_period }
`;
const yesterday = { operator: "in_last", count: 1, unit: "day", completed: true };

beforeEach(async () => {
  fake.members.set("everyone", [
    ...["revenue", "count", "aov", "web", "store", "margin"].map((name) => ({
      name: `orders.${name}`,
      kind: "measure" as const,
      type: "number",
    })),
    { name: "orders.channel", kind: "dimension", type: "string" },
    { name: "orders.ordered_at", kind: "dimension", type: "time" },
  ]);
  repo = await draftsRepo(fake.cube, APP);
  await mkdir(join(repo.repoDir, "hubs"), { recursive: true });
  await writeFile(join(repo.repoDir, "hubs", "trade.yaml"), HUB);
});

async function values(inputs?: Record<string, unknown>, more: { draft?: boolean } = {}) {
  const context = repo.as("sam@acme.com");
  const app = await findApp(context, "sales");
  return inputsIn(context, app, { hub: "trade", inputs, ...more });
}

/** Why the values are refused, or nothing when they aren't. */
async function refusal(...asked: Parameters<typeof values>): Promise<string> {
  try {
    await values(...asked);
    return "";
  } catch (error) {
    if (error instanceof CommandError) {
      return error.message;
    }
    throw error;
  }
}

it("starts at the hub's defaults, and takes its filters by the hub's names", async () => {
  expect(await values()).toMatchObject({ range: { count: 30 } });
  expect(await values({ period: yesterday })).toMatchObject({ range: { count: 1 } });
});

it("refuses a name the hub replaces, one it has not, a wrong value, and a draft", async () => {
  expect(await refusal({ range: yesterday })).toContain("Give period.");
  expect(await refusal({ nope: 1 })).toContain("no filter or input named nope");
  expect(await refusal({ period: "never" })).not.toBe("");
  expect(await refusal({}, { draft: true })).toContain("published app");
});

it("refuses a value the hub's filter doesn't offer, though the app's input does", async () => {
  expect(await values({ shop: "Store" })).toMatchObject({ channel: "Store" });
  expect(await refusal({ shop: "Phone" })).toContain("Phone isn't one of Web, Store");
});

it("gives dataset.run and app.check the hub's filters", async () => {
  fake.queries.length = 0;
  await repo.run("sam@acme.com", "dataset.run", { app: "sales", dataset: "totals", hub: "trade" });
  expect(JSON.stringify(fake.queries)).toContain("2026-10-19");
  expect(
    await repo.run("sam@acme.com", "app.check", {
      app: "sales",
      hub: "trade",
      components: ["margin"],
    }),
  ).toMatchObject({ ok: true, result: { inputs: { range: { count: 30 } } } });
  expect(
    await repo.run("sam@acme.com", "dataset.run", {
      app: "sales",
      dataset: "totals",
      hub: "none-such",
    }),
  ).toMatchObject({ ok: false, error: { code: "not_found" } });
});

it("opens the app's page with the hub's filters for export.app and view.screenshot", async () => {
  const opened: string[] = [];
  const capture = async ({ url }: { readonly url: string }) => {
    opened.push(url);
    return Promise.resolve(Buffer.from("made-up picture"));
  };
  const context = { ...repo.as("sam@acme.com"), webUrl: "http://localhost:4000", capture };
  const asked = { app: "sales", hub: "trade", inputs: { period: yesterday } };
  const replies = [
    await runCommand("export.app", { ...asked, format: "png" }, context),
    await runCommand("view.screenshot", asked, context),
  ];
  expect(replies).toMatchObject([{ ok: true }, { ok: true }]);
  expect(opened).toHaveLength(2);
  for (const url of opened) {
    expect(JSON.parse(new URL(url).searchParams.get("range") ?? "")).toMatchObject({ count: 1 });
  }
});
