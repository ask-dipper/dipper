import { expect, it } from "bun:test";
import Type from "typebox";
import { Value } from "typebox/value";
import { runCommand } from "../registry.ts";
import type { Capture } from "../apps/render.ts";
import { matching } from "../test/matching.ts";
import { draftsRepo } from "../test/drafts-repo.ts";
import { cubeReply, fakeCube } from "../test/fake-cube.ts";

const fake = fakeCube();

it("stops the browser when the person stops waiting for the file", async () => {
  const captures: Capture[] = [];
  const repo = await draftsRepo(fake.cube);
  const { signal } = new AbortController();
  const result = await runCommand(
    "export.app",
    { app: "sales", format: "pdf" },
    {
      ...repo.as("li@acme.com"),
      webUrl: "http://127.0.0.1:5173",
      signal,
      capture: async (capture) => {
        captures.push(capture);
        return Promise.resolve(Buffer.from("%PDF-"));
      },
    },
  );
  expect(result).toMatchObject({ ok: true });
  expect(captures[0]?.signal).toBe(signal);
});

const TABLES = `id: sales
title: Orders
owner: li@acme.com
access: { visibility: restricted, groups: [finance] }
datasets:
  totals: { measures: [orders.count] }
layout:
  - { id: left, type: table, at: { x: 0, y: 0, w: 6, h: 8 }, dataset: totals }
  - { id: right, type: table, at: { x: 6, y: 0, w: 6, h: 8 }, dataset: totals }
`;

it("shares a file's rows between its tables, and gives one table all of them", async () => {
  const rows: (string | null)[] = [];
  const repo = await draftsRepo(fake.cube, TABLES);
  const context = {
    ...repo.as("li@acme.com"),
    webUrl: "http://127.0.0.1:5173",
    capture: async ({ url }: Capture) => {
      rows.push(new URL(url).searchParams.get("fileRows"));
      return Promise.resolve(Buffer.from("%PDF-"));
    },
  };
  await runCommand("export.app", { app: "sales", format: "pdf" }, context);
  await runCommand("export.app", { app: "sales", component: "left", format: "png" }, context);
  // An AI model looks at the page as people see it, at a size it can take in.
  await runCommand("view.screenshot", { app: "sales" }, context);
  expect(rows).toEqual(["100", "200", null]);
});

const DERIVED = `id: sales
title: Orders
owner: li@acme.com
datasets:
  totals: { measures: [orders.count], dimensions: [orders.status] }
  pairs: { source: derived, sql: "SELECT a.orders_status AS one, b.orders_status AS two FROM totals a CROSS JOIN totals b" }
layout:
  - { id: left, type: table, at: { x: 0, y: 0, w: 6, h: 8 }, dataset: pairs }
`;

it("holds every row of a derived dataset once the person accepts more than 10,000", async () => {
  const members = {
    measures: { "orders.count": "Orders" },
    dimensions: { "orders.status": "Status" },
  };
  const statuses = Array.from({ length: 101 }, (_, i) => ({ "orders.status": `s${String(i)}` }));
  fake.members.set("everyone", [
    { name: "orders.count", kind: "measure" },
    { name: "orders.status", kind: "dimension", type: "string" },
  ]);
  const repo = await draftsRepo(fake.cube, DERIVED);
  const save = async (more: object = {}) => {
    fake.replies.push(cubeReply(statuses, members));
    const input = { app: "sales", dataset: "pairs", ...more };
    return runCommand("export.dataset", input, repo.as("li@acme.com"));
  };
  expect(await save()).toMatchObject({
    ok: false,
    error: { code: "over_limit", message: matching(/more than 10,000 rows.*pastLimit: true/) },
  });
  const saved = await save({ pastLimit: true });
  const { csv } = Value.Parse(Type.Object({ csv: Type.String() }), saved.ok ? saved.result : saved);
  // A header, then every pair.
  expect(csv.trim().split("\r\n")).toHaveLength(1 + 101 * 101);
});
