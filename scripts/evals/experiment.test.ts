import { commandDefinition } from "@dipper/core";
import { rejectionOf } from "../test/rejection.ts";
import { expect, it } from "bun:test";
import { readFile } from "node:fs/promises";
import { prepare } from "./manifest.ts";
import { summarize } from "./metrics.ts";
const plan = `name: smoke
suites: [writes, writes]
runs: 2
concurrency: 2
variants:
  - { name: control, model: faux/faux-1 }
  - { name: brief, model: faux/faux-1, instructions: concise }`;
it("previews 100 independently graded cases in the matched Sol/Astra comparison", async () => {
  const { manifest, selected } = await prepare(
    await readFile("fixtures/experiments/jev-scorecard.yaml", "utf8"),
  );
  for (const { name, expect: first, followUp } of selected.values()) {
    const checks = [first, followUp?.expect].flatMap((turn) => [turn?.command, turn?.alternative]);
    for (const check of checks.filter((item) => item !== undefined)) {
      expect(commandDefinition(check.name), `${name}: ${check.name}`).toBeDefined();
    }
  }
  expect(manifest.experiment.grading).toBe("jev");
  expect(manifest.cases).toHaveLength(100);
  expect(manifest.jobs).toHaveLength(400);
  expect(manifest.cases.every((item) => (item.rubric?.questions.length ?? 0) >= 2)).toBe(true);
  expect(new Set(manifest.cases.map((item) => item.rubric?.difficulty))).toEqual(
    new Set(["easy", "medium", "hard"]),
  );
  expect(manifest.cases.filter((item) => item.suites.includes("judgment"))).toHaveLength(30);
  expect(manifest.experiment.variants.map((v) => [v.model, v.thinking, v.discovery])).toEqual(
    ["openai-codex/gpt-6.2-sol", "openai-codex/gpt-6.3-astra"].flatMap((model) =>
      ["standard", "preload-three"].map((mode) => [model, "low", mode]),
    ),
  );
});

it("repeats only named cases across every variant and rejects missing names before paying", async () => {
  const retry = `${plan}\ncases: [confirm-orders-history]`;
  const { manifest } = await prepare(retry);
  expect(manifest.jobs.map((j) => j.case)).toEqual(
    Array.from({ length: 4 }, () => "confirm-orders-history"),
  );
  expect(
    await rejectionOf(
      prepare(retry.replace("confirm-orders-history", "confirm-orders-history, find-skills")),
    ),
  ).toBeInstanceOf(Error);
});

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
