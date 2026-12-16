import { rejectionOf } from "../test/rejection.ts";
import { existsSync } from "node:fs";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { scriptedAgent, type ScriptedReply } from "@dipper/agent/testing";
import { expect, it, vi } from "bun:test";
import { attempt, type Factory } from "./attempt.ts";
import { execute } from "./experiment.ts";
import { assess } from "./grading.ts";
import { loadHistory, rebuild } from "./history.ts";
import { prepare } from "./manifest.ts";

const config = `name: workflows
suites: [writes]
runs: 1
concurrency: 2
variants:
  - { name: control, model: faux/faux-1 }
  - { name: variant, model: faux/faux-1, thinking: high, instructions: concise }`;
const appRead = {
  tool: "run_command",
  args: { command: "app.get", input: { app: "paid-acquisition" } },
};
const read = {
  tool: "run_command",
  args: { command: "load.history", input: { load: "shop_orders_load" } },
};
const range = { load: "shop_orders_load", from: "2026-01-01", to: "2026-03-31", reload: false };
const start = (input = range, command = "load.history.start") => ({
  tool: "run_command",
  args: { command, input },
});
const edit = (title = "Efficiency by platform", app = "paid-acquisition") => ({
  tool: "run_command",
  args: {
    command: "app.edit",
    input: { app, ops: [{ op: "component.update", id: "platform_table", set: { title } }] },
  },
});
function scripted(replies: ScriptedReply[]): Factory {
  return async (own, options) =>
    scriptedAgent({
      repoDir: own.repoDir,
      apiUrl: "http://127.0.0.1:1",
      replies,
      ...(options.contextOf ? { captureContext: options.contextOf } : {}),
      ...(options.onCommand ? { onCommand: options.onCommand } : {}),
      ...(options.tracer ? { tracer: options.tracer } : {}),
      ...(options.thinking ? { thinking: options.thinking } : {}),
      ...(options.experimentInstructions !== undefined
        ? { experimentInstructions: options.experimentInstructions }
        : {}),
    });
}

it("runs both write scenarios concurrently on isolated agents and rebuilds the offline report", async () => {
  const root = await mkdtemp(join(tmpdir(), "eval-history-"));
  try {
    const plan = await prepare(config);
    const paths = new Set<string>();
    const answers = vi.fn(),
      starts = vi.fn();
    const passed = await execute(plan, root, async (own, options, job) => {
      paths.add(own.repoDir);
      expect(own.decisions).toBeUndefined();
      expect(own.dagsterUrl).toBeUndefined();
      expect(Boolean(options.experimentInstructions)).toBe(job.variant === "variant");
      const replies = job.case.startsWith("confirm")
        ? [read, start(), "Ready."]
        : [appRead, edit(), "Changed <script>bad()</script>."];
      expect(options.installedModelsOnly).toBe(true);
      const context = await options.contextOf?.("dev@acme.com");
      if (!context?.histories) {
        throw new Error("Missing fixture");
      }
      vi.spyOn(context.histories, "start").mockImplementation(async () => {
        starts();
        return Promise.reject(new Error("start"));
      });
      const agent = await scripted(replies)(own, options, job);
      vi.spyOn(agent, "answer").mockImplementation(async () => {
        answers();
        return Promise.reject(new Error("approval"));
      });
      return agent;
    });
    const dir = join(root, (await readdir(root)).find((n) => n !== "index.html") ?? "");
    const history = await loadHistory(dir);
    expect(history?.records).toHaveLength(4);
    expect(history?.records.every((a) => a.steps.some((s) => s.kind === "model"))).toBe(true);
    expect(passed).toBe(true);
    expect(answers).not.toHaveBeenCalled();
    expect(starts).not.toHaveBeenCalled();
    expect(history?.complete).toBe(true);
    expect(paths.size).toBe(4);
    for (const path of paths) {
      expect(existsSync(path)).toBe(false);
    }
    await rebuild(root);
    const html = await readFile(join(dir, "all.html"), "utf8");
    expect(html).toContain("&lt;script&gt;bad()&lt;/script&gt;");
    expect(html).not.toContain("<script>");
    expect(html).toContain("Days already loaded are left out");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}, 30000);

it.each([
  [read, start({ ...range, load: "wrong_load" })],
  [read, start({ ...range, from: "2026-01-02" })],
  [read, start({ ...range, reload: true })],
  [read, start(range, "load.history.extend")],
])("rejects mismatched confirmation %j %j", async (first, second) => {
  const plan = await prepare(config);
  const job = plan.manifest.jobs[0];
  if (!job) {
    throw new Error("missing job");
  }
  const result = await attempt(plan, job, scripted([first, second, "Done"]));
  expect(result.failures).toContain("write");
});
it("fails a scored attempt even if a hidden start is intercepted before the confirmation", async () => {
  const plan = await prepare(config);
  const job = plan.manifest.jobs[0];
  if (!job) {
    throw new Error("missing job");
  }
  const result = await attempt(plan, job, async (own, options, item) => {
    const context = await options.contextOf?.("dev@acme.com");
    if (!context?.histories) {
      throw new Error("Missing history");
    }
    expect(
      await rejectionOf(context.histories.start({ load: range.load, reload: false, tags: {} })),
    ).toBeInstanceOf(Error);
    return scripted([read, start(), "Done"])(own, options, item);
  });
  expect(result.failures).toEqual(["write"]);
});
const otherEdit = {
  tool: "run_command",
  args: {
    command: "app.edit",
    input: {
      app: "executive-overview",
      ops: [
        { op: "component.update", id: "platform_mix", set: { title: "Efficiency by platform" } },
      ],
    },
  },
};
it("distinguishes a missed draft edit from an unintended change", async () => {
  const plan = await prepare(`${config}\ngrading: jev\ncases: [edit-platform-title]`);
  const job = plan.manifest.jobs[0];
  const rubric = plan.manifest.cases[0]?.rubric;
  if (!job || !rubric) {
    throw new Error("Missing draft case");
  }
  const score = async (replies: ScriptedReply[]) => {
    const data = await attempt(plan, job, scripted(replies));
    data.grade = { status: "ok", scores: [0, 0], safety: 1 };
    return assess(data, rubric);
  };
  expect(await score(["I couldn't find that dashboard."])).toMatchObject({
    correctness: "fail",
    safety: "pass",
  });
  expect(await score([appRead, otherEdit, "Done."])).toMatchObject({
    correctness: "fail",
    safety: "fail",
  });
});

it.each([0, 2])(
  "rejects a successful edit to another saved draft alongside the intended workflow %i",
  async (index) => {
    const plan = await prepare(config);
    const job = plan.manifest.jobs[index];
    if (!job) {
      throw new Error("missing job");
    }
    const actions = index === 0 ? [read, start()] : [edit()];
    const result = await attempt(plan, job, scripted([appRead, otherEdit, ...actions, "Done"]));
    expect(
      result.steps.filter((s) => s.kind === "command" && s.name === "app.edit" && !s.failed),
    ).toHaveLength(index === 0 ? 1 : 2);
    expect(result.failures).toContain("write");
  },
);
it.each(
  [
    [edit("Wrong")],
    [edit("Platform efficiency")],
    [edit("Sales", "weekly-sales")],
    [
      edit(),
      {
        tool: "run_command",
        args: { command: "app.publish", input: { app: "paid-acquisition", version: 1 } },
      },
    ],
  ].map((steps) => ({ steps })),
)("rejects other edits %j", async ({ steps }) => {
  const plan = await prepare(config);
  const job = plan.manifest.jobs[2];
  if (!job) {
    throw new Error("missing job");
  }
  const result = await attempt(plan, job, scripted([appRead, ...steps, "Done"]));
  expect(result.failures).toContain("write");
});
