import { expect, it } from "bun:test";
import Type from "typebox";
import { libraryFixture } from "../test/library.ts";
import { salesCube } from "../test/drafts-repo.ts";
import { answer } from "../test/result.ts";
import { Catalogue } from "../discover/schema.ts";
import { ExampleView } from "../discover/example-schema.ts";
import { onlyMe } from "../discover/share-schema.ts";
import { CheckResult } from "../alerts/schema.ts";
import { RoutineView } from "../routines/schema.ts";

const fake = salesCube();
const sample = "The sample count crossed your example threshold.";
const base = {
  title: "Weekly count",
  sample,
  schedule: "0 9 * * 1",
  intendedAudience: "Marketing",
};
const routine = {
  ...base,
  category: "Routines",
  prompt: "Show weekly orders.",
  requires: ["orders.count"],
};
const alert = {
  ...base,
  category: "Alerts",
  condition: { measure: "orders.count", comparison: "below", threshold: 120 },
};
const audience = { ...onlyMe(), groups: ["marketing"] };
const reference = { id: "example:orders", version: 1 };
const plan = Type.Object({
  command: Type.String(),
  input: Type.Object({
    name: Type.String(),
    schedule: Type.String(),
    prompt: Type.Optional(Type.String()),
  }),
});
const reply = {
  annotation: {
    measures: { "orders.count": { title: "Order count", type: "number" } },
    dimensions: {},
    timeDimensions: {},
  },
  data: [{ "orders.count": "85" }],
};
async function setup() {
  const { call, as } = await libraryFixture();
  const run = async (who: string, name: string, input: object = {}) =>
    call(who, name, input, { cube: fake.cube });
  return { run, as };
}
it("can cancel after seeing a sample, then preview a real check as the reader without creating an alert", async () => {
  const { run, as } = await setup();
  fake.members.set("everyone", [
    { name: "orders.count", kind: "measure" },
    { name: "orders.ordered_at", kind: "dimension", type: "time" },
  ]);
  expect(await run("sam", "example.get", { id: reference.id })).toMatchObject({
    ok: true,
    result: {
      sample: "The store received 85 orders yesterday, below the target of 100.",
      ready: true,
    },
  });
  expect(answer(plan, await run("sam", "example.plan", reference)).command).toBe("alert.create");
  expect(fake.queries).toHaveLength(0);
  fake.replies.push(reply);
  const result = answer(CheckResult, await run("sam", "example.check", reference));
  expect(result.triggered).toBe(true);
  expect(result.row).toMatchObject({ value: 85, threshold: 100 });
  expect(fake.queries).toHaveLength(1);
  expect(await as("sam").alerts?.list("sam@acme.com")).toEqual([]);
  fake.members.set("everyone", []);
  expect(await run("sam", "example.check", reference)).toMatchObject({ ok: false });
  expect(fake.queries).toHaveLength(1);
});
it("counts every matching product and limits only the displayed names", async () => {
  const { run } = await setup();
  const id = "example:low";
  fake.members.set("everyone", [
    { name: "inventory.days_of_cover", kind: "measure" },
    { name: "inventory.product", kind: "dimension" },
  ]);
  fake.replies.push({
    annotation: {
      measures: { "inventory.days_of_cover": { title: "Cover", type: "number" } },
      dimensions: { "inventory.product": { title: "Product", type: "string" } },
      timeDimensions: {},
    },
    data: Array.from({ length: 28 }, (_, i) => ({
      "inventory.product": `Item ${String(i)}`,
      "inventory.days_of_cover": i === 27 ? "20" : "3",
    })),
  });
  const result = answer(CheckResult, await run("sam", "example.check", { id, version: 1 }));
  expect(result.triggered).toBe(true);
  expect(result.row["matches"]).toBe(27);
  expect(String(result.row["items"]).split(", ")).toHaveLength(25);
});
it("uses one accessible supply measure with its own product split and rechecks it before each trial", async () => {
  const { run } = await setup();
  const fields = (cube: string) => [
    { name: `${cube}.avg_days_of_supply`, kind: "measure" as const, shortTitle: "Days of supply" },
    { name: `${cube}.product_title`, kind: "dimension" as const, shortTitle: "Product" },
  ];
  const id = "example:low";
  const get = async () => answer(ExampleView, await run("sam", "example.get", { id }));
  fake.members.set("everyone", fields("warehouse"));
  const first = await get();
  expect(first.conditionInWords).toBe("Days of supply by Product falls below 7.");
  expect(first.condition).toMatchObject({
    measure: "warehouse.avg_days_of_supply",
    split: "warehouse.product_title",
  });
  expect(first.version).not.toBe(1);
  const key = { id, version: first.version };
  const stock = { id: "collection:stock" };
  expect(await run("sam", "catalogue.get", stock)).toMatchObject({
    result: { ready: true, status: "Ready" },
  });
  expect(await run("sam", "collection.get", stock)).toMatchObject({
    result: { verified: 0, total: 3 },
  });
  fake.members.set("everyone", fields("other"));
  expect((await get()).version).not.toBe(first.version);
  expect(await run("sam", "example.check", key)).toMatchObject({
    ok: false,
    error: { code: "conflict" },
  });
  fake.members.set("everyone", [...fields("warehouse"), ...fields("other")]);
  const ambiguous = await get();
  expect(ambiguous.ready).toBe(false);
  expect(ambiguous.condition).toBeUndefined();
  expect(ambiguous.conditionInWords).toBeUndefined();
  fake.members.set("everyone", [
    { name: "warehouse.avg_days_of_supply", kind: "measure" },
    { name: "other.product_title", kind: "dimension" },
  ]);
  expect((await get()).ready).toBe(false);
  expect(await run("sam", "catalogue.get", stock)).toMatchObject({
    result: { ready: false, status: "Needs data" },
  });
  expect(await run("sam", "example.plan", key)).toMatchObject({ ok: false });
  expect(fake.queries).toHaveLength(0);
});

it("shares only an example, without a live object, private context, a schedule or grants", async () => {
  const { run, as } = await setup();
  expect(await run("li", "example.create", { ...routine, grants: ["unrestricted"] })).toMatchObject(
    { ok: false },
  );
  expect(await run("li", "example.create", { ...alert, schedule: "bad" })).toMatchObject({
    ok: false,
  });
  const first = answer(ExampleView, await run("li", "example.create", routine));
  const id = first.id;
  expect(await run("maya", "example.get", { id })).toMatchObject({ ok: false });
  const shared = answer(
    ExampleView,
    await run("li", "example.share", { id, version: first.version, audience }),
  );
  const target = { id, version: shared.version };
  const planned = answer(plan, await run("ana", "example.plan", target));
  expect(planned).toEqual({
    command: "routine.create",
    input: { name: base.title, prompt: routine.prompt, schedule: base.schedule },
  });
  expect(await run("ana", "example.try", target)).toMatchObject({
    ok: true,
    result: { text: routine.prompt },
  });
  expect(await as("ana").routines?.list({ owner: "ana@acme.com" })).toEqual([]);
  const made = answer(RoutineView, await run("ana", planned.command, planned.input));
  expect(made).toMatchObject({ grants: [], owner: "ana@acme.com", state: "active" });
  const list = async (who: string) =>
    answer(Catalogue, await run(who, "catalogue.list", { library: "Mine", category: "Routines" }));
  expect((await list("ana")).map((row) => row.id)).toEqual([`routine:${made.id}`]);
  expect((await list("li")).map((row) => row.id)).toEqual([id]);
  expect(await run("ana", "example.remove", target)).toMatchObject({ ok: false });
  expect(await run("li", "example.remove", target)).toMatchObject({ ok: true });
  expect(await run("ana", "example.plan", target)).toMatchObject({ ok: false });
  expect(await run("ana", "routine.get", { id: made.id })).toMatchObject({ ok: true });
});
it("sharing an alert never unlocks the creator's measure or copies delivery preferences", async () => {
  const { run } = await setup();
  const restricted = { ...alert, condition: { ...alert.condition, measure: "orders.cogs" } };
  expect(await run("li", "example.create", { ...restricted, app: "mine" })).toMatchObject({
    ok: false,
  });
  expect(await run("ana", "example.create", restricted)).toMatchObject({ ok: false });
  const { id, version } = answer(ExampleView, await run("li", "example.create", restricted));
  const shared = answer(ExampleView, await run("li", "example.share", { id, version, audience }));
  const target = { id, version: shared.version };
  const other = await run("ana", "example.get", { id });
  expect(other).toMatchObject({ ok: true, result: { ready: false } });
  expect(JSON.stringify(other)).not.toContain("orders.cogs");
  expect(await run("ana", "example.check", target)).toMatchObject({ ok: false });
  expect(await run("ana", "example.plan", target)).toMatchObject({ ok: false });
  expect(await run("li", "example.check", { id, version })).toMatchObject({ ok: false });
  expect(await run("li", "example.share", { ...target, audience: onlyMe() })).toMatchObject({
    ok: true,
  });
  expect(await run("ana", "example.get", { id })).toMatchObject({ ok: false });
  expect(fake.queries).toHaveLength(0);
});
