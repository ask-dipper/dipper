// Tests for who drafts a metric and who publishes it (concept/metrics.md#adding-a-metric): an
// editor with the warehouse scope keeps drafts of their own, and never publishes one.
import { beforeEach, expect, it } from "bun:test";
import type { Role } from "../access/result.ts";
import type { Context } from "../command.ts";
import { runCommand } from "../registry.ts";
import { fakeCube } from "../test/fake-cube.ts";
import { matching } from "../test/matching.ts";
import { authorIn, BIG, repoWithModel, resetCube, reviewed } from "../test/metric-repo.ts";

const fake = fakeCube(resetCube);
const DRAFT = { kind: "metric", name: "orders.big_orders" };
const MINE = { ...BIG, title: "Very big orders" };
const MY_DRAFT = { kind: "metric", name: "orders.very_big_orders" };

let repoDir: string;

/** An editor in the repo, as access.yaml has them or with another role, holding these scopes. */
function analyst(scopes: readonly string[] = ["warehouse"], role: Role = "editor"): Context {
  const context = authorIn(fake, "li@acme.com", repoDir);
  return { ...context, person: { ...context.person, role, scopes } };
}
const developer = (): Context => authorIn(fake, "omar@acme.com", repoDir);

/** Maya, an admin and an editor, holding the warehouse scope. */
function admin(): Context {
  const context = authorIn(fake, "maya@acme.com", repoDir);
  return { ...context, person: { ...context.person, scopes: ["warehouse"] } };
}

const refused = (code: string, pattern: RegExp) => ({
  ok: false,
  error: { code, message: matching(pattern) },
});

beforeEach(async () => {
  repoDir = await repoWithModel();
  await reviewed(repoDir, "orders", [{ name: "order_value", type: "number", pii: false }]);
});

it("lets an editor with the warehouse scope draft a metric that only a developer publishes", async () => {
  expect(await runCommand("metric.draft", MINE, analyst())).toMatchObject({ ok: true });
  const publish = { ...MY_DRAFT, version: 1 };
  expect(await runCommand("draft.publish", publish, analyst())).toMatchObject(
    refused("forbidden", /needs the developer role/),
  );
  // An admin may run draft.publish for other kinds, and still doesn't publish a metric.
  for (const input of [publish, { drafts: [publish] }]) {
    expect(await runCommand("draft.publish", input, admin())).toMatchObject(
      refused("forbidden", /are for developers/),
    );
  }
  expect(await runCommand("draft.list", { kind: "metric" }, developer())).toMatchObject({
    ok: true,
    result: [{ name: MY_DRAFT.name, by: "li@acme.com" }],
  });
  fake.draftMembers.set("everyone", [{ name: MY_DRAFT.name, kind: "measure" }]);
  fake.replies.push({
    annotation: { measures: {}, dimensions: {}, timeDimensions: {} },
    data: [{ [MY_DRAFT.name]: "3" }],
  });
  expect(await runCommand("draft.publish", publish, developer())).toMatchObject({ ok: true });
});

it("shows them only their own drafts, and never saves over someone else's", async () => {
  expect(await runCommand("metric.draft", BIG, developer())).toMatchObject({ ok: true });
  expect(await runCommand("metric.draft", MINE, analyst())).toMatchObject({ ok: true });
  expect(await runCommand("draft.list", {}, analyst())).toMatchObject({
    ok: true,
    result: [{ kind: "metric", name: MY_DRAFT.name }],
  });
  const query = { measures: [DRAFT.name], drafts: [DRAFT] };
  for (const [name, input] of [
    ["draft.get", DRAFT],
    ["draft.preview", DRAFT],
    ["draft.query", query],
    ["draft.discard", { ...DRAFT, version: 1 }],
  ] as const) {
    expect(await runCommand(name, input, analyst())).toMatchObject(
      refused("not_found", /There is no draft of orders\.big_orders/),
    );
  }
  expect(await runCommand("metric.draft", { ...BIG, version: 1 }, analyst())).toMatchObject(
    refused("forbidden", /Someone else is drafting orders\.big_orders/),
  );
  expect(await runCommand("draft.discard", { ...MY_DRAFT, version: 1 }, analyst())).toMatchObject({
    ok: true,
  });
});

it("keeps other drafts, and everyone else, as they were", async () => {
  expect(await runCommand("draft.list", { kind: "segment" }, analyst())).toMatchObject(
    refused("forbidden", /are for developers/),
  );
  expect(await runCommand("metric.draft", BIG, analyst([]))).toMatchObject(
    refused("forbidden", /needs the developer role/),
  );
  expect(await runCommand("metric.draft", BIG, analyst(["warehouse"], "viewer"))).toMatchObject(
    refused("forbidden", /needs the editor role/),
  );
  const can = async (context: Context) => runCommand("metric.list", {}, context);
  expect(await can(analyst())).toMatchObject({
    result: { can: { draftMetric: true, addMetric: false } },
  });
  expect(await can(analyst([]))).toMatchObject({
    result: { can: { draftMetric: false, addMetric: false } },
  });
});
