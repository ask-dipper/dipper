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

it("reads new metrics once, keeping automatic comparisons to the draft's visible measures", async () => {
  const context = authorIn(fake, "omar@acme.com", await repoWithModel());
  fake.draftMembers.set("everyone", [{ name: "orders.placed", kind: "measure" }]);
  fake.replies.push(cubeReply([{ "orders.placed": 7 }]));
  resultOf(await runCommand("metric.draft", { ...count, name: "placed" }, context));
  const request = { kind: "metric", name: "orders.placed" };
  const result = resultOf(await runCommand("draft.preview", request, context));
  expect(result).toMatchObject({ comparedWith: [], byMonth: null });
  expect(result).not.toHaveProperty("before");
  const explicit = { ...request, compare: ["orders.count"] };
  expect(await runCommand("draft.preview", explicit, context)).toMatchObject({ ok: false });
  expect(fake.queries).toMatchObject([{ measures: ["orders.placed"] }]);
});

it("compares a segment with all rows without asking for monthly numbers", async () => {
  const repo = await repoWithModel();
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
    { name: "orders.large", kind: "segment" },
  ]);
  const answer = (query: unknown) =>
    reply(typeof query === "object" && query !== null && "segments" in query ? 3 : 10);
  fake.replies.push(answer, answer);
  const request = { kind: "segment", name: "orders.large" };
  const result = resultOf(await runCommand("draft.preview", request, context));
  expect(result).toMatchObject({ share: 0.3, metrics: ["orders.count"] });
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
