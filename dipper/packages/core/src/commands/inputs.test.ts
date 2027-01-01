// The values a filter offers, which stop at a limit and can be searched past it.
import { beforeAll, expect, it } from "bun:test";
import { runCommand } from "../registry.ts";
import { draftsRepo } from "../test/drafts-repo.ts";
import { cubeReply, fakeCube } from "../test/fake-cube.ts";

const fake = fakeCube(({ members }) => {
  members.clear();
  members.set("everyone", [
    { name: "orders.sku", kind: "dimension", type: "string" },
    { name: "orders.size", kind: "dimension", type: "number" },
  ]);
});
let repo: Awaited<ReturnType<typeof draftsRepo>>;
beforeAll(async () => {
  repo = await draftsRepo(
    fake.cube,
    `id: sales
title: Stock
owner: li@acme.com
access: { visibility: restricted, groups: [finance] }
inputs:
  sku: { type: select, options: { dimension: orders.sku } }
  size: { type: select, options: { dimension: orders.size } }
  shop: { type: select, options: [Leeds, York] }
layout: []
`,
  );
});

const values = (count: number) =>
  cubeReply(
    Array.from({ length: count }, (_, i) => ({ "orders.sku": `SKU ${String(i)}` })),
    { dimensions: { "orders.sku": "SKU" } },
  );
const options = async (input: object) =>
  runCommand("input.options", { app: "sales", ...input }, repo.as("li@acme.com"));

it("says when a dimension has more values than the list holds", async () => {
  fake.replies.push(values(1001));
  const cut = await options({ input: "sku" });
  expect(cut).toMatchObject({ ok: true, result: { truncated: true } });
  expect(cut).toHaveProperty("result.options.length", 1000);

  fake.replies.push(values(1000));
  const whole = await options({ input: "sku" });
  expect(whole).toHaveProperty("result.options.length", 1000);
  expect(whole).not.toHaveProperty("result.truncated");
});

it("looks for the text in every value, not only the ones listed", async () => {
  fake.replies.push(values(1));
  await options({ input: "sku", search: "lin" });
  expect(fake.queries.at(-1)).toMatchObject({
    filters: [{ member: "orders.sku", operator: "contains", values: ["lin"] }],
  });
  fake.replies.push(cubeReply([{ "orders.size": 12 }]));
  await options({ input: "size", search: "12" });
  expect(fake.queries.at(-1)).toMatchObject({
    filters: [{ member: "orders.size", operator: "equals", values: ["12"] }],
  });
  expect(await options({ input: "size", search: "large" })).toMatchObject({
    result: { options: [] },
  });
  expect(fake.queries).toHaveLength(2);
});

it("searches a list written in the app without asking Cube", async () => {
  expect(await options({ input: "shop", search: "LEE" })).toMatchObject({
    result: { options: ["Leeds"] },
  });
  expect(fake.queries).toHaveLength(0);
});

it("names the app's inputs when it has none by the name", async () => {
  expect(await options({ input: "store" })).toMatchObject({
    ok: false,
    error: { message: "App sales has no input store. Its inputs are sku, size, shop." },
  });
});
