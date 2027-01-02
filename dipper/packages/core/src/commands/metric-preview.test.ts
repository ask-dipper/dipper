// A changed metric is shown beside the published number, over the same dates
// (concept/metrics.md#changing-or-removing-one). Each side needs its own permission.
import { expect, it } from "bun:test";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { resultOf } from "../calls/command.ts";
import { startFakeCube } from "../cube/fake.ts";
import { runCommand } from "../registry.ts";
import { cubeReply, fakeCube } from "../test/fake-cube.ts";
import { authorIn, ORDERS, repoWithModel, resetCube, reviewed } from "../test/metric-repo.ts";

const count = {
  cube: "orders",
  name: "count",
  title: "Number of orders",
  description: "Every order placed.",
  type: "count",
  format: "number",
  better: "higher",
};
const preview = { kind: "metric", name: "orders.count", compare: [] };
const reply = (n: number) =>
  cubeReply([{ "orders.count": n }], { measures: { "orders.count": "Orders" } });
const fake = fakeCube(resetCube);

it("keeps the same days and months on both sides when a query runs past midnight", async () => {
  const repo = await repoWithModel();
  const dated = ORDERS.replace("    joins:", "    meta: { date: placed }\n    joins:").replace(
    "    dimensions:\n",
    "    dimensions:\n      - name: placed\n        type: time\n        sql: placed_at\n",
  );
  await writeFile(join(repo, "model/cubes/orders.yml"), dated);
  const server = await startFakeCube({
    load: (_query, response, _cache, draft) => {
      response.end(JSON.stringify(reply(draft === undefined ? 10 : 7)));
    },
  });
  try {
    resetCube(server);
    server.members
      .get("everyone")
      ?.push({ name: "orders.placed", kind: "dimension", type: "time" });
    const context = {
      ...authorIn(server, "omar@acme.com", repo),
      now: () =>
        new Date(server.queries.length === 0 ? "2026-12-01T04:59:59Z" : "2026-12-01T05:00:01Z"),
    };
    resultOf(await runCommand("metric.draft", count, context));
    const result = resultOf(await runCommand("draft.preview", preview, context));
    expect(result).toMatchObject({
      days: { from: "2026-10-31", to: "2026-11-29" },
      months: { from: "2025-11-01", to: "2026-10-31" },
      total: { rows: [{ "orders.count": 7 }] },
      before: { total: { rows: [{ "orders.count": 10 }] } },
    });
    expect(server.queries).toHaveLength(4);
    expect(new Set(server.queries.map((query) => JSON.stringify(query))).size).toBe(2);
  } finally {
    server.close();
  }
});

it.each(["draft", "published"])("reports the draft error when %s fails first", async (first) => {
  const failures = new Map<string, () => void>();
  const server = await startFakeCube({
    load: (_query, response, _cache, draft) => {
      const side = draft === undefined ? "published" : "draft";
      failures.set(side, () => {
        response.writeHead(400);
        response.end(JSON.stringify({ error: `Bad ${side}` }));
      });
      if (failures.size === 2) {
        failures.get(first)?.();
        failures.get(first === "draft" ? "published" : "draft")?.();
      }
    },
  });
  try {
    resetCube(server);
    const context = authorIn(server, "omar@acme.com", await repoWithModel());
    resultOf(await runCommand("metric.draft", count, context));
    expect(await runCommand("draft.preview", preview, context)).toMatchObject({
      ok: false,
      error: { code: "invalid_input", message: "Bad draft" },
    });
  } finally {
    server.close();
  }
});

it("omits the published number when the person can query only the draft", async () => {
  const context = authorIn(fake, "omar@acme.com", await repoWithModel());
  fake.members.set("everyone", []);
  fake.draftMembers.set("everyone", [{ name: "orders.count", kind: "measure" }]);
  fake.replies.push(reply(7));
  resultOf(await runCommand("metric.draft", count, context));
  const result = resultOf(await runCommand("draft.preview", preview, context));
  expect(result).toMatchObject({ total: { rows: [{ "orders.count": 7 }] }, byMonth: null });
  expect(result).not.toHaveProperty("before");
  expect(fake.queries).toHaveLength(1);
});

it.each<[string, string, string[]]>([
  ["its first metric", ORDERS, ["orders.count"]],
  [
    "after a count with a filter",
    ORDERS.replace(
      "    measures:\n",
      `    measures:\n      - { name: cancelled, title: Cancelled, type: count, filters: [{ sql: "{CUBE}.is_cancelled" }] }\n`,
    ),
    ["orders.count", "orders.cancelled"],
  ],
  [
    "after a count of one column's values",
    ORDERS.replace(
      "    measures:\n",
      "    measures:\n      - { name: refunded, title: Refunded, type: count, sql: refunded_at }\n",
    ),
    ["orders.count", "orders.refunded"],
  ],
  [
    "the only one, with a filter",
    ORDERS.replace(/( *)type: count\n/, '$&$1filters: [{ sql: "NOT {CUBE}.is_cancelled" }]\n'),
    ["orders.count"],
  ],
])("compares a segment with all rows by the cube's count, %s", async (_where, model, metrics) => {
  const repo = await repoWithModel();
  await writeFile(join(repo, "model/cubes/orders.yml"), model);
  await reviewed(repo, "orders", [{ name: "order_value", pii: false }]);
  const context = authorIn(fake, "omar@acme.com", repo);
  const segment = {
    cube: "orders",
    title: "Large",
    description: "Orders over $300.",
    sql: "{CUBE}.order_value > 300",
  };
  resultOf(await runCommand("segment.draft", segment, context));
  fake.draftMembers.set("everyone", [
    { name: "orders.count", kind: "measure" },
    { name: "orders.cancelled", kind: "measure" },
    { name: "orders.refunded", kind: "measure" },
    { name: "orders.large", kind: "segment" },
  ]);
  const answer = (query: unknown) =>
    reply(typeof query === "object" && query !== null && "segments" in query ? 3 : 10);
  fake.replies.push(answer, answer);
  const request = { kind: "segment", name: "orders.large" };
  const result = resultOf(await runCommand("draft.preview", request, context));
  expect(result).toMatchObject({ share: 0.3, metrics });
  expect(result).not.toHaveProperty("days");
  expect(fake.queries).toHaveLength(2);
});

it("does not read either number for someone outside the draft's audience", async () => {
  const author = authorIn(fake, "omar@acme.com", await repoWithModel());
  resultOf(await runCommand("metric.draft", { ...count, groups: ["finance"] }, author));
  const context = { ...author, person: { ...author.person, groups: ["marketing"] } };
  const result = resultOf(await runCommand("draft.preview", preview, context));
  expect(result).toMatchObject({ total: null, byMonth: null, comparedWith: [] });
  expect(result).not.toHaveProperty("before");
  expect(fake.queries).toHaveLength(0);
});
