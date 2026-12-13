import { rejectionOf } from "../test/rejection.ts";
import { scriptedAgent } from "@dipper/agent/testing";
import { readFile } from "node:fs/promises";
import { contextFor, listCommands, type Decider } from "@dipper/core";
import { expect, it, vi } from "bun:test";
import { page } from "./dashboard.ts";
import { totalCost } from "./metrics.ts";
import { complete } from "./history.ts";
import { experiment } from "./experiment.ts";
import { acmeConfig, attempt } from "./attempt.ts";
import { prepare, jobsFor } from "./manifest.ts";
import { suggest } from "./discovery.ts";

const ask = "Check the reports available to me.";
const scores = new Map([
  ["app.list", 0.91],
  ["hub.list", 0.84],
  ["skill.list", 0.7],
  ["term.list", 0.67],
]);
function ranked() {
  return vi.fn<Decider>(async ({ questions }) =>
    Promise.resolve({
      ok: true,
      inputTokens: 1000,
      probabilities: Object.fromEntries(
        Object.entries(questions).map(([key, q]) => [
          key,
          [...scores].find(([name]) => q.instructions.includes(`${name}:`))?.[1] ?? 0.2,
        ]),
      ),
    }),
  );
}

it("prepares four balanced variants on twenty first messages", async () => {
  const { manifest } = await prepare(
    await readFile("fixtures/experiments/jev-command-discovery.yaml", "utf8"),
  );
  expect(manifest.jobs).toHaveLength(240);
  expect(
    manifest.cases
      .filter((c) => !c.suites.includes("writes"))
      .every((c) => c.requiredChecks[0]?.includes("writes") === true),
  ).toBe(true);
  expect(manifest.experiment.variants.map((v) => v.discovery)).toEqual([
    "standard",
    "ranked",
    "preload-one",
    "preload-three",
  ]);
  expect(manifest.cases.every((c) => c.requiredChecks.length === 1)).toBe(true);
});

it.each([
  ["ranked", 0],
  ["preload-one", 1],
  ["preload-three", 3],
] as const)(
  "ranks only permitted commands and preloads the right schemas for %s",
  async (mode, count) => {
    const context = await contextFor(acmeConfig(), "sam@acme.com", { name: "chat" });
    const decide = ranked();
    const answer = await suggest(mode, ask, context, decide);
    expect(decide).toHaveBeenCalledTimes(1);
    const request = decide.mock.calls[0]?.[0];
    expect(request?.state).toBe(ask);
    const questions = Object.values(request?.questions ?? {});
    expect(questions.length).toBe(listCommands(context).length - 4);
    expect(questions.map((q) => q.instructions).join(" ")).not.toMatch(
      /source\.add:|query\.run:|discover:|command\.describe:|command\.list:/,
    );
    expect(answer.report.picks.map((p) => p.name)).toEqual(["app.list", "hub.list", "skill.list"]);
    expect(answer.report.picks.filter((p) => p.preloaded)).toHaveLength(count);
    expect(answer.report.inputTokens).toBe(1000);
    expect(answer.instructions).toContain("91%");
    expect(answer.instructions.match(/"input":/g)?.length ?? 0).toBe(count);
  },
);
it("skips oversized descriptions whole and still preloads a smaller match", async () => {
  const context = await contextFor(acmeConfig(), "dev@acme.com", { name: "chat" });
  const answer = await suggest("preload-three", ask, context, async ({ questions }) =>
    Promise.resolve({
      ok: true,
      probabilities: Object.fromEntries(
        Object.entries(questions).map(([key, q]) => [
          key,
          q.instructions.includes(" answer.show:")
            ? 0.99
            : q.instructions.includes(" app.list:")
              ? 0.88
              : 0,
        ]),
      ),
    }),
  );
  expect(answer.instructions.length).toBeLessThanOrEqual(16_000);
  expect(answer.report.picks.map((p) => [p.name, p.preloaded])).toEqual([
    ["answer.show", false],
    ["app.list", true],
  ]);
  expect(answer.instructions).toContain('"name":"app.list"');
  expect(answer.instructions).not.toContain('"name":"answer.show"');
});
it("runs no discovery for the control and exactly one per experimental conversation", async () => {
  const plan = await prepare(
    await readFile("fixtures/experiments/jev-command-discovery.yaml", "utf8"),
  );
  const { manifest } = plan;
  manifest.cases = manifest.cases.filter((c) => c.name === "available-reports");
  manifest.experiment.runs = 1;
  manifest.jobs = jobsFor(manifest);
  const decide = ranked();
  const received = new Map<string, string | undefined>();
  const records = await Promise.all(
    manifest.jobs.map(async (job) =>
      attempt(
        plan,
        job,
        async (own, options) => {
          received.set(job.variant, options.experimentInstructions);
          return scriptedAgent({
            repoDir: own.repoDir,
            apiUrl: "http://127.0.0.1:1",
            ...(options.contextOf ? { captureContext: options.contextOf } : {}),
            ...(options.onCommand ? { onCommand: options.onCommand } : {}),
            ...(options.experimentInstructions !== undefined
              ? { experimentInstructions: options.experimentInstructions }
              : {}),
            replies: [
              { tool: "run_command", args: { command: "app.list", input: {} } },
              "Reports.",
            ],
          });
        },
        () => 0,
        decide,
      ),
    ),
  );
  expect(received.get("control")).toBeUndefined();
  expect(received.get("ranked")).toContain("91%");
  expect(received.get("preload-one")).toContain('"input"');
  expect(decide).toHaveBeenCalledTimes(3);
  expect(records.map((a) => a.failures)).toEqual([[], [], [], []]);
  expect(complete(manifest, records)).toBe(true);
  for (const a of records.slice(1)) {
    expect(a.ms).toBe(a.discovery?.ms);
    expect(a.turns[0]?.toolMs).toBe(a.discovery?.ms);
    expect(totalCost(a)).toBeCloseTo(0.000042, 8);
  }
  const html = page({ manifest, records, complete: true }, "all");
  expect(html).toContain("100.0%");
  expect(html).toContain("app.list 91% (preloaded)");
  expect(html).not.toContain("These are the command.describe results");
}, 15000);
it("allows discovery previews without a key and refuses paid jobs before starting the stack when unconfigured", async () => {
  const start = vi.fn();
  const file = "fixtures/experiments/jev-command-discovery.yaml";
  const key = "DIPPER_TYPESAFE_API_KEY";
  const previous = Bun.env[key];
  Bun.env[key] = "";
  try {
    expect(await experiment([file, "--dry-run"], start)).toBe(0);
    expect((await rejectionOf(experiment([file], start))).message).toContain(
      "DIPPER_TYPESAFE_API_KEY",
    );
    expect(start).not.toHaveBeenCalled();
  } finally {
    if (previous === undefined) {
      Reflect.deleteProperty(Bun.env, key);
    } else {
      Bun.env[key] = previous;
    }
  }
});
it("supplies no instructions for weak matches or a timeout", async () => {
  const context = await contextFor(acmeConfig(), "sam@acme.com", { name: "chat" });
  const decide = ranked();
  for (const raw of ["  ", "x".repeat(4001)]) {
    expect((await suggest("preload-three", raw, context, decide)).report.status).toBe("skipped");
  }
  expect(decide).not.toHaveBeenCalled();
  const timeout = await suggest("ranked", ask, context, async () =>
    Promise.resolve({ ok: false, reason: "timeout" }),
  );
  expect(timeout.instructions).toBe("");
  expect(timeout.report.status).toBe("timeout");
  const low = await suggest("preload-three", ask, context, async () =>
    Promise.resolve({ ok: true, probabilities: { c0: 0.21 } }),
  );
  expect(low.instructions).toBe("");
});
