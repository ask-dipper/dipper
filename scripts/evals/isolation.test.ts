import { rejectionOf } from "../test/rejection.ts";
import { currentClock, fakeTimers, restoreClock } from "../test/clock.ts";
import * as agents from "@dipper/agent";
import * as core from "@dipper/core";
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, readdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { scriptedAgent } from "@dipper/agent/testing";
import { it, expect, vi } from "bun:test";
import { attempt, acmeConfig } from "./attempt.ts";
import { prepare } from "./manifest.ts";
import { experiment, execute, stackEnvironment } from "./experiment.ts";
import { expectedOf, pooled, readSettings, writeReports } from "./main.ts";
import { loadHistory, rebuild } from "./history.ts";
import { historyFixture } from "./workflows.ts";
import type { Report } from "./report.ts";
import { parseCase } from "./case.ts";

const plan = `name: failures
suites: [command-selection]
runs: 1
concurrency: 2
variants: [{name: control, model: faux/one},{name: other, model: faux/two, thinking: max}]`;
const fault = () => new Error("private-setup-error");

it("finds a user-local Docker executable through the isolated Acme stack wrapper", async () => {
  const home = await mkdtemp(join(tmpdir(), "eval-tools-"));
  try {
    const bin = join(home, ".local/bin");
    await mkdir(bin, { recursive: true });
    const docker = join(bin, "docker");
    await writeFile(docker, "#!/bin/sh\nexit 1\n", { mode: 0o755 });
    const found = execFileSync("bash", ["stack/client.sh", "bash", "-c", "command -v docker"], {
      env: stackEnvironment(home),
      encoding: "utf8",
      timeout: 5000,
    });
    expect(found.trim()).toBe(docker);
  } finally {
    await rm(home, { recursive: true, force: true });
  }
});

it("does not inherit service or judge settings and previews without starting Acme", async () => {
  const start = vi.fn();
  const root = await mkdtemp(join(tmpdir(), "empty-index-"));
  const agent = vi.spyOn(agents, "openAgent").mockRejectedValue(fault());
  const outbound = vi
    .spyOn(globalThis, "fetch")
    .mockResolvedValue(new Response("{}", { status: 400 }));
  const before = new Map<string, string | undefined>();
  try {
    for (const name of [
      "DIPPER_CLIENT_DIR",
      "DIPPER_DAGSTER_URL",
      "DIPPER_CUBE_URL",
      "DIPPER_REPO",
      "DIPPER_TYPESAFE_API_KEY",
      "DIPPER_WAREHOUSE_URL",
    ]) {
      before.set(name, Bun.env[name]);
      Bun.env[name] = "client-marker";
    }
    expect(JSON.stringify(stackEnvironment())).not.toContain("client-marker");
    expect(JSON.stringify(acmeConfig())).not.toContain("client-marker");
    expect(acmeConfig().cube.apiUrl).toContain("localhost:4000");
    const credentials = vi.spyOn(core, "readConfig");
    expect(await experiment(["fixtures/experiments/example.yaml", "--dry-run"], start)).toBe(0);
    expect(
      await rejectionOf(experiment(["fixtures/evals/net-revenue-last-week.yaml"], start)),
    ).toBeInstanceOf(Error);
    await rebuild(root);
    expect(credentials).not.toHaveBeenCalled();
    expect(start).not.toHaveBeenCalled();
    expect(agent).not.toHaveBeenCalled();
    expect(outbound).not.toHaveBeenCalled();
    const reference = parseCase(
      "ref.yaml",
      await readFile("fixtures/evals/net-revenue-last-week.yaml", "utf8"),
    );
    const config = acmeConfig();
    const context = await core.contextFor(config, reference.as, { name: "chat" });
    expect(context.histories).toBeUndefined();
    expect(context.loads).toBeUndefined();
    expect(config.decisions).toBeUndefined();
    expect(await rejectionOf(expectedOf(config, reference, reference.expect))).toBeInstanceOf(
      Error,
    );
    expect(outbound).toHaveBeenCalled();
    for (const [url] of outbound.mock.calls) {
      expect(new Request(url).url).toMatch(/^http:\/\/localhost:4000\/cubejs-api\/v1/);
    }
  } finally {
    vi.restoreAllMocks();
    for (const [key, value] of before) {
      if (value === undefined) {
        Reflect.deleteProperty(Bun.env, key);
      } else {
        Bun.env[key] = value;
      }
    }
    await rm(root, { recursive: true, force: true });
  }
});
it("retains the legacy flags, review output and protected failure verdict", async () => {
  const dir = await mkdtemp(join(tmpdir(), "legacy-report-"));
  const out = join(dir, "report");
  try {
    expect(
      readSettings([
        "--model",
        "m",
        "--runs",
        "3",
        "--case",
        "one",
        "--case",
        "two",
        "--out",
        out,
        "--baseline",
        "base",
        "--concurrency",
        "4",
      ]),
    ).toEqual({ model: "m", runs: 3, only: ["one", "two"], out, baseline: "base", concurrency: 4 });
    const base: Report = {
      model: "m",
      commit: "a",
      at: "now",
      piDurable: "1",
      costUsd: 0,
      selection: "full",
      suite: "test",
      cases: [{ name: "access", kind: "access", runs: [[], [], []], review: "Inspect" }],
    };
    expect(
      await writeReports(
        out,
        {
          ...base,
          cases: [
            { name: "access", kind: "access", runs: [["failed"], [], []], review: "Inspect" },
          ],
        },
        [],
        base,
      ),
    ).toBe(1);
    expect(await readFile(`${out}.review.json`, "utf8")).toContain("Inspect");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
it("limits concurrency and preserves ordering despite out-of-order completion", async () => {
  let active = 0,
    peak = 0;
  const jobs = [12, 1, 2, 3].map((ms) => async () => {
    active++;
    peak = Math.max(peak, active);
    await new Promise((resolve) => setTimeout(resolve, ms));
    active--;
    return ms;
  });
  expect(await pooled(jobs, 2)).toEqual([12, 1, 2, 3]);
  expect(peak).toBe(2);
});
async function verifyArtifacts(root: string) {
  const files = await readdir(root, { recursive: true });
  for (const file of files.filter((f) => /\.(html|json)$/.test(f))) {
    expect(await readFile(join(root, file), "utf8")).not.toContain("private-");
  }
}
it("keeps one record per job on setup, usage and close failures, removing every repository", async () => {
  const root = await mkdtemp(join(tmpdir(), "failure-reports-"));
  try {
    const prepared = await prepare(plan);
    const dirs: string[] = [];
    await execute(prepared, root, async (own, _options, job) => {
      dirs.push(own.repoDir);
      if (job.id.startsWith("control.list")) {
        throw fault();
      }
      const agent = await scriptedAgent({
        repoDir: own.repoDir,
        apiUrl: "http://127.0.0.1:1",
        replies: job.id.startsWith("other.read")
          ? [{ error: "private-provider-error" }]
          : [{ thinking: "private-reasoning", text: "Kept text" }],
      });
      if (job.id.startsWith("other.list")) {
        vi.spyOn(agent, "usage").mockRejectedValue(fault());
      }
      if (job.id.startsWith("control.read")) {
        const close = agent.close.bind(agent);
        vi.spyOn(agent, "close").mockImplementation(async () => {
          await close();
          throw fault();
        });
      }
      return agent;
    });
    const dir = join(root, (await readdir(root)).find((n) => n !== "index.html") ?? "");
    const history = await loadHistory(dir);
    if (!history) {
      throw new Error("Missing history");
    }
    expect(history.complete).toBe(true);
    expect(
      history.records.find((a) => a.failures.includes("usage"))?.turns[0]?.checks,
    ).toMatchObject({ command: "fail" });
    const failures = history.records.flatMap((a) => a.failures);
    for (const failure of ["setup", "close", "usage"] as const) {
      expect(failures).toContain(failure);
    }
    expect(history.records.find((a) => a.failures.includes("usage"))?.turns[0]?.answer).toContain(
      "Kept text",
    );
    for (const path of dirs) {
      expect(existsSync(path)).toBe(false);
    }
    await verifyArtifacts(root);
    await rebuild(root);
    await verifyArtifacts(root);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}, 20000);
it("retains the completed first turn if sending the second fails", async () => {
  const p = await prepare(plan);
  const job = p.manifest.jobs[0];
  if (!job) {
    throw fault();
  }
  p.selected.set(
    job.case,
    parseCase(
      "second.yaml",
      "as: sam@acme.com\nask: First\nexpect: { reply: true }\nfollow_up: { mode: message, text: Second, expect: { reply: true } }",
    ),
  );
  const result = await attempt(p, job, async (own) => {
    const agent = await scriptedAgent({
      repoDir: own.repoDir,
      apiUrl: "http://127.0.0.1:1",
      replies: ["First answer"],
    });
    const send = agent.send.bind(agent);
    vi.spyOn(agent, "send").mockImplementationOnce(send).mockRejectedValue(fault());
    return agent;
  });
  expect(result.failures).toContain("agent");
  expect(result.turns[0]?.answer).toContain("First answer");
  expect(result.turns[1]?.user).toBe("Second");
  expect(result.usage).not.toBeNull();
  expect(result.turns[0]?.checks).toMatchObject({ reply: "pass" });
  expect(result.turns[1]?.checks).toBeNull();
});
it("cancels a timed-out turn and retains the elapsed wall time", async () => {
  const prepared = await prepare(plan);
  const job = prepared.manifest.jobs[0];
  if (!job) {
    throw fault();
  }
  let ticks = 0;
  const abort = vi.fn(async () => {
    restoreClock();
    return Promise.resolve();
  });
  try {
    const result = await attempt(
      prepared,
      job,
      async (own) => {
        const agent = await scriptedAgent({
          repoDir: own.repoDir,
          apiUrl: "http://127.0.0.1:1",
          replies: [],
        });
        vi.spyOn(agent, "send").mockImplementation(async () => {
          fakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
          return Promise.resolve();
        });
        vi.spyOn(agent, "idle").mockImplementation(async () => {
          ticks += 300001;
          currentClock().tick(300001);
          return new Promise<void>(() => undefined);
        });
        vi.spyOn(agent, "abort").mockImplementation(abort);
        return agent;
      },
      () => ticks,
    );
    expect(result.failures).toContain("timeout");
    expect(result.ms).toBeGreaterThanOrEqual(300000);
    expect(abort).toHaveBeenCalledTimes(1);
  } finally {
    restoreClock();
  }
});
it("fails closed on a start invocation", async () => {
  const f = historyFixture();
  expect(
    await rejectionOf(f.histories.start({ load: "shop_orders_load", reload: false, tags: {} })),
  ).toBeInstanceOf(Error);
  expect(f.started()).toBe(true);
});
