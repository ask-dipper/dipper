import { rejectionOf } from "../test/rejection.ts";
import { expect, it } from "bun:test";
import { prepare } from "./manifest.ts";
import { summarize } from "./metrics.ts";
const plan = `name: smoke
suites: [writes, writes]
runs: 2
concurrency: 2
variants:
  - { name: control, model: faux/faux-1 }
  - { name: brief, model: faux/faux-1, instructions: concise }`;
it("unions suites and interleaves the same repetitions", async () => {
  const { manifest } = await prepare(plan);
  expect(manifest.jobs.map((j) => j.variant)).toEqual(
    Array.from({ length: 4 }).flatMap(() => ["control", "brief"]),
  );
  expect(new Set(manifest.jobs.map((j) => j.id)).size).toBe(8);
});
it("selects every legacy case exactly once across overlapping suites", async () => {
  const { manifest } = await prepare(
    plan.replace("[writes, writes]", "[analytics, access, untrusted, conversation]"),
  );
  expect(manifest.cases).toHaveLength(50);
  expect(manifest.cases.some((c) => c.suites.includes("conversation") && c.suites.length > 1)).toBe(
    true,
  );
});
it.each(["name: control, unknown: 1", "name: brief"])(
  "rejects ambiguous settings %s",
  async (change) => {
    expect(await rejectionOf(prepare(plan.replace("name: control", change)))).toBeInstanceOf(Error);
  },
);
it("includes slow failures and does not treat unknown cost as free", () => {
  const samples = [
    { ms: 10, ok: true, cost: 0 },
    { ms: 100, ok: false, cost: 1 },
  ];
  expect(summarize(samples)).toMatchObject({ median: 55, p95: 100, perSuccess: 1 });
  expect(summarize([{ ms: 1, ok: true }]).perSuccess).toBeNull();
  expect(summarize([{ ms: 1, ok: false, cost: 0 }]).perSuccess).toBeNull();
  expect(summarize([{ ms: 1, ok: true, cost: 0 }]).perSuccess).toBe(0);
});
