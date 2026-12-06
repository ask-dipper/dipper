import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { existingDbtModels } from "../sources/raw-read.ts";
import type { Context } from "../command.ts";
import type { DbtCheck, DbtChecks } from "../dbt/checks.ts";
import type { DbtDraftBody } from "../dbt/draft.ts";
import { memoryDrafts } from "../drafts/store.ts";
import { DROPS, type Drops } from "../loads/drop-runner.ts";
import { CommandError } from "../errors.ts";
import type { LoadRunner } from "../loads/runner.ts";
import { runCommand } from "../registry.ts";
import { commitFile, git } from "../repo/git.ts";
import { lockFileFor } from "../repo/lock.ts";
import { repoWithMarts } from "../test/cube-repo.ts";
import { contextIn } from "./client-repo.ts";

vi.mock("../sources/raw-read.ts", { spy: true });

const CUBE = { apiUrl: "http://127.0.0.1:1", secret: "test" };
const OMAR = "omar@acme.com";

/** A change to fct_refunds, which marts.yml describes and flags customer_email in. */
const REFUNDS = {
  model: "fct_refunds",
  description: "One row per refund.",
  sql: "select refund_id, customer_email from {{ source('shopify', 'refunds') }}",
  columns: [
    { name: "refund_id", description: "The refund.", type: "bigint", pii: false, unique: true },
    { name: "customer_email", description: "Who asked.", type: "varchar", pii: false },
  ],
};

const RUN = { id: "r-1", status: "succeeded" as const };
const passed = (version: number): DbtCheck => ({
  run: RUN,
  version,
  failed: 0,
  problems: [],
  nodes: [],
});
const PUBLISH = { kind: "dbt", name: REFUNDS.model, version: 1 };
const SQL = "transform/models/fct_refunds.sql";
const YAML = "transform/models/marts.yml";

let repoDir: string;
let drafts: ReturnType<typeof memoryDrafts<DbtDraftBody>>;
let checks: {
  start: ReturnType<typeof vi.fn<DbtChecks["start"]>>;
  latest: ReturnType<typeof vi.fn<DbtChecks["latest"]>>;
  rules: DbtChecks["rules"];
};
let loads: { start: ReturnType<typeof vi.fn<LoadRunner["start"]>> };
let drop: ReturnType<typeof vi.fn<Drops["start"]>>;

beforeEach(async () => {
  repoDir = await repoWithMarts();
  drafts = memoryDrafts<DbtDraftBody>();
  checks = {
    start: vi.fn<DbtChecks["start"]>(),
    latest: vi.fn<DbtChecks["latest"]>(),
    rules: { start: vi.fn<DbtChecks["start"]>(), latest: vi.fn<DbtChecks["latest"]>() },
  };
  loads = {
    start: vi.fn<LoadRunner["start"]>().mockResolvedValue({ id: "b-1", status: "queued" }),
  };
  drop = vi.fn<Drops["start"]>().mockResolvedValue({ id: "d-1", status: "queued" });
});

/** A person's context with the drafts, the checks, and loads that only start. */
const as = (email: string): Context => ({
  ...contextIn(repoDir, email, CUBE),
  draftStores: { dbt: drafts },
  dbtChecks: checks,
  loads: {
    list: vi.fn(),
    locations: vi.fn(),
    start: loads.start,
    switchSchedule: vi.fn(),
    reload: vi.fn(),
  },
  drops: { start: drop },
});

/** Adds a plain model whose SQL reads fct_refunds, and commits it. */
async function addReader(): Promise<void> {
  await mkdir(join(repoDir, "transform", "models"), { recursive: true });
  await writeFile(
    join(repoDir, "transform", "models", "fct_refund_days.sql"),
    "select refunded_at::date as day from {{ ref('fct_refunds') }}\n",
  );
  await git(repoDir, ["add", "."]);
  await git(repoDir, ["-c", "user.name=S", "-c", "user.email=s@acme.com", "commit", "-qm", "Add"]);
}

/** Adds a snapshot whose YAML, in the folder, watches fct_refunds, and commits it. */
async function addSnapshot(folder = "snapshots", relation = 'ref( "fct_refunds" )'): Promise<void> {
  const file = `transform/${folder}/refund_history.yml`;
  await mkdir(join(repoDir, "transform", folder), { recursive: true });
  await writeFile(
    join(repoDir, file),
    [
      "snapshots:",
      "  - name: refund_history",
      `    relation: ${relation}`,
      "    config: { unique_key: refund_id, strategy: check, check_cols: [refund_id] }",
      "",
    ].join("\n"),
  );
  await commitFile(repoDir, file, { author: OMAR, message: "Watch refunds" });
}

async function checkDraft(): Promise<string> {
  checks.start.mockResolvedValue(RUN);
  expect(await runCommand("draft.check", PUBLISH, as(OMAR))).toMatchObject({ ok: true });
  const commit = (await git(repoDir, ["rev-parse", "dipper/dbt-check/fct_refunds"])).trim();
  checks.latest.mockResolvedValue({ ...passed(1), commit });
  return commit;
}

describe("draft.preview of a dbt model", () => {
  it("shows the files before and after, what reads the model, and flags it drops", async () => {
    await addReader();
    await runCommand("dbt.draft", REFUNDS, as(OMAR));
    checks.latest.mockResolvedValue(passed(1));

    const preview = await runCommand(
      "draft.preview",
      { kind: "dbt", name: "fct_refunds" },
      as(OMAR),
    );

    expect(preview).toMatchObject({
      ok: true,
      result: {
        model: "fct_refunds",
        version: 1,
        changes: true,
        readers: { models: ["fct_refund_days"], cubes: [] },
        unflagged: ["customer_email"],
        check: { version: 1, current: true },
      },
    });
    const files = preview.ok ? JSON.stringify(preview.result) : "";
    expect(files).toContain('"file":"transform/models/marts.yml","before":"models:');
    expect(files).not.toContain('"file":"transform/models/fct_refunds.sql","before"');
  });
});

describe("draft.publish of a dbt model", () => {
  beforeEach(async () => {
    await runCommand("dbt.draft", REFUNDS, as(OMAR));
  });

  it("requires the losing concurrent publisher to recheck the shared YAML", async () => {
    const events = { ...REFUNDS, model: "fct_events", description: "Updated event declaration." };
    expect(await runCommand("dbt.draft", events, as(OMAR))).toMatchObject({ ok: true });
    const refundsCommit = await checkDraft();
    const eventModel = { kind: "dbt", name: events.model, version: 1 };
    expect(await runCommand("draft.check", eventModel, as(OMAR))).toMatchObject({ ok: true });
    const eventsCommit = (await git(repoDir, ["rev-parse", "dipper/dbt-check/fct_events"])).trim();
    checks.latest.mockImplementation(async (model) =>
      Promise.resolve({
        ...passed(1),
        commit: model === REFUNDS.model ? refundsCommit : eventsCommit,
      }),
    );
    const published = await Promise.all(
      [REFUNDS, events].map(async ({ model }) =>
        runCommand("draft.publish", { kind: "dbt", name: model, version: 1 }, as(OMAR)),
      ),
    );
    expect(published.filter((outcome) => outcome.ok)).toHaveLength(1);
    expect(published.find((outcome) => !outcome.ok)).toMatchObject({ error: { code: "conflict" } });
    const retry = published[0]?.ok === true ? eventModel : PUBLISH;
    expect(await runCommand("draft.check", retry, as(OMAR))).toMatchObject({ ok: true });
    const commit = (await git(repoDir, ["rev-parse", `dipper/dbt-check/${retry.name}`])).trim();
    checks.latest.mockResolvedValue({ ...passed(1), commit });
    expect(
      await runCommand("draft.publish", { kind: "dbt", name: retry.name, version: 1 }, as(OMAR)),
    ).toMatchObject({ ok: true });
    const yaml = await git(repoDir, ["show", "HEAD:transform/models/marts.yml"]);
    expect(yaml).toContain(REFUNDS.description);
    expect(yaml).toContain(events.description);
  });

  it("requires a fresh check when the shared YAML changes even though the draft version stays the same", async () => {
    await checkDraft();
    const path = join(repoDir, YAML);
    const yaml = `${await readFile(path, "utf8")}\n  - name: fct_new\n    description: A new model.\n`;
    await writeFile(path, yaml);
    const head = await git(repoDir, ["rev-parse", "HEAD"]);

    const refused = await runCommand("draft.publish", PUBLISH, as(OMAR));
    expect(refused).toMatchObject({ ok: false, error: { code: "conflict" } });
    expect(refused.ok ? "" : refused.error.message).toContain("draft.check");
    expect(await git(repoDir, ["rev-parse", "HEAD"])).toBe(head);
    expect(await readFile(path, "utf8")).toBe(yaml);
    expect(loads.start).not.toHaveBeenCalled();
    expect(await drafts.list()).toHaveLength(1);

    const checked = await checkDraft();
    await expect(runCommand("draft.publish", PUBLISH, as(OMAR))).resolves.toMatchObject({
      ok: true,
    });
    await expect(
      git(repoDir, ["diff", "--exit-code", checked, "HEAD", "--", SQL, YAML]),
    ).resolves.toBe("");
  });

  it("commits the draft as the person, removes it with its check's branch and scratch, and starts dbt_build", async () => {
    await checkDraft();
    await git(repoDir, ["branch", "dipper/dbt-check/fct_orders"]);
    await writeFile(join(repoDir, "README.md"), "Client repo\n");
    await commitFile(repoDir, "README.md", { author: OMAR, message: "Add a README" });

    await expect(
      runCommand("draft.publish", { kind: "dbt", name: "fct_refunds", version: 1 }, as(OMAR)),
    ).resolves.toEqual({
      ok: true,
      result: {
        model: "fct_refunds",
        files: [SQL, YAML],
        build: { id: "b-1", status: "queued" },
      },
    });
    expect(await git(repoDir, ["log", "-1", "--format=%ae %s"])).toBe(
      `${OMAR} Publish dbt model fct_refunds\n`,
    );
    expect(await git(repoDir, ["status", "--porcelain"])).toBe("");
    expect(await git(repoDir, ["branch", "--list", "--format=%(refname:short)", "dipper/*"])).toBe(
      "dipper/dbt-check/fct_orders\n",
    );
    expect(drop).toHaveBeenCalledExactlyOnceWith(
      DROPS.dbtScratch,
      "fct_refunds",
      { "dipper/started-by": OMAR, "dipper/surface": "cli" },
      undefined,
    );
    expect(await readFile(join(repoDir, SQL), "utf8")).toBe(`${REFUNDS.sql}\n`);
    expect(loads.start).toHaveBeenCalledWith(
      {
        load: "dbt_build",
        settings: {},
        tags: {
          "dipper/started-by": OMAR,
          "dipper/surface": "cli",
          "dipper/published-dbt-model": "fct_refunds",
        },
      },
      undefined,
    );
    await expect(runCommand("draft.list", { kind: "dbt" }, as(OMAR))).resolves.toEqual({
      ok: true,
      result: [],
    });
  });

  it.each([
    ["no check", undefined, "has no check"],
    ["a check of another version", passed(2), "has no check"],
    [
      "a check still running",
      { ...passed(1), run: { id: "r", status: "running" as const } },
      "hasn't finished",
    ],
    [
      "a failed check",
      { ...passed(1), run: { id: "r", status: "failed" as const }, failed: 1 },
      "failed",
    ],
    ["a passed check without a commit", passed(1), "draft.check"],
    [
      "a passed check with an unreadable commit",
      { ...passed(1), commit: "a".repeat(40) },
      "draft.check",
    ],
  ])("refuses a draft with %s, and commits nothing", async (_, check, said) => {
    checks.latest.mockResolvedValue(check);
    const head = await git(repoDir, ["rev-parse", "HEAD"]);
    const published = await runCommand(
      "draft.publish",
      { kind: "dbt", name: "fct_refunds", version: 1 },
      as(OMAR),
    );
    expect(published).toMatchObject({ ok: false, error: { code: "conflict" } });
    expect(published.ok ? "" : published.error.message).toContain(said);
    expect(await git(repoDir, ["rev-parse", "HEAD"])).toBe(head);
    expect(loads.start).not.toHaveBeenCalled();
  });

  it("refuses a version the person didn't see", async () => {
    checks.latest.mockResolvedValue(passed(1));
    await expect(
      runCommand("draft.publish", { kind: "dbt", name: "fct_refunds", version: 2 }, as(OMAR)),
    ).resolves.toMatchObject({ ok: false, error: { code: "conflict" } });
  });

  it("refuses an uncommitted local file even when it matches the check", async () => {
    const commit = await checkDraft();
    const head = await git(repoDir, ["rev-parse", "HEAD"]);
    const sql = await git(repoDir, ["show", `${commit}:${SQL}`]);
    await writeFile(join(repoDir, SQL), sql);

    const refused = await runCommand("draft.publish", PUBLISH, as(OMAR));
    expect(refused).toMatchObject({ ok: false, error: { code: "conflict" } });
    expect(refused.ok ? "" : refused.error.message).toContain(SQL);
    expect(await git(repoDir, ["rev-parse", "HEAD"])).toBe(head);
    expect(await readFile(join(repoDir, SQL), "utf8")).toBe(sql);
    expect(loads.start).not.toHaveBeenCalled();
    expect(await drafts.list()).toHaveLength(1);
  });

  it("says why dbt_build didn't start, and keeps the commit", async () => {
    await checkDraft();
    loads.start.mockRejectedValue(
      new CommandError("not_found", "There is no load named dbt_build."),
    );
    await expect(
      runCommand("draft.publish", { kind: "dbt", name: "fct_refunds", version: 1 }, as(OMAR)),
    ).resolves.toMatchObject({
      ok: true,
      result: {
        buildProblem:
          "It is committed, but dbt_build didn't start: There is no load named dbt_build.",
      },
    });
    expect(await git(repoDir, ["log", "-1", "--format=%s"])).toBe(
      "Publish dbt model fct_refunds\n",
    );
  });

  it("removes the draft while it still holds the write lock its commit took", async () => {
    await checkDraft();
    const { path } = await lockFileFor(repoDir);
    const held: boolean[] = [];
    const update = drafts.update.bind(drafts);
    vi.spyOn(drafts, "update").mockImplementation(async (name, expected, next) => {
      held.push(
        await stat(path).then(
          () => true,
          () => false,
        ),
      );
      return update(name, expected, next);
    });

    await expect(runCommand("draft.publish", PUBLISH, as(OMAR))).resolves.toMatchObject({
      ok: true,
    });
    expect(held).toEqual([true]);
  });

  it("keeps a draft saved while the publish runs, since it waits for the commit and the clear", async () => {
    await checkDraft();
    const again = { ...REFUNDS, description: "One row per refund, drafted again." };
    let saved: ReturnType<typeof runCommand> | undefined;
    const update = drafts.update.bind(drafts);
    vi.spyOn(drafts, "update").mockImplementation(async (name, expected, next) => {
      // Asked for as the publish clears its draft: it takes its turn behind the publish.
      saved ??= runCommand("dbt.draft", again, as(OMAR));
      return update(name, expected, next);
    });

    await expect(runCommand("draft.publish", PUBLISH, as(OMAR))).resolves.toMatchObject({
      ok: true,
    });
    await expect(saved).resolves.toMatchObject({ ok: true, result: { version: 3 } });
    expect(await drafts.get(REFUNDS.model)).toMatchObject({
      version: 3,
      draft: { definition: { description: again.description } },
    });
  });

  it("starts dbt_build and says what stays when its check's branch and scratch can't be cleared", async () => {
    await checkDraft();
    // Git refuses to delete a branch whose ref something else holds.
    await writeFile(join(repoDir, ".git/refs/heads/dipper/dbt-check/fct_refunds.lock"), "");
    drop.mockRejectedValue(new CommandError("upstream", "Dagster didn't answer."));

    const published = await runCommand("draft.publish", PUBLISH, as(OMAR));

    expect(published).toMatchObject({
      ok: true,
      result: { files: [SQL, YAML], build: { id: "b-1", status: "queued" } },
    });
    const problem = JSON.stringify(published);
    expect(problem).toContain("The check's branch dipper/dbt-check/fct_refunds wasn't deleted");
    expect(problem).toContain("dbt_check_drop didn't start: Dagster didn't answer.");
    expect(await drafts.list()).toEqual([]);
  });

  it("refuses an admin who isn't a developer", async () => {
    await expect(
      runCommand(
        "draft.publish",
        { kind: "dbt", name: "fct_refunds", version: 1 },
        as("maya@acme.com"),
      ),
    ).resolves.toMatchObject({ ok: false, error: { code: "forbidden" } });
  });
});

describe("dbt.remove", () => {
  it("refuses while a model or a cube reads it, naming them", async () => {
    await addReader();
    await writeFile(
      join(repoDir, "transform", "models", "fct_refunds.sql"),
      "select 1 as refund_id\n",
    );
    await expect(runCommand("dbt.remove", { model: "fct_refunds" }, as(OMAR))).resolves.toEqual({
      ok: false,
      error: {
        code: "conflict",
        message:
          "fct_refunds is read by the models fct_refund_days, so it can't be removed. Change those first.",
      },
    });
    const orders = await runCommand("dbt.remove", { model: "fct_orders" }, as(OMAR));
    expect(orders.ok ? "" : orders.error.message).toContain("the cubes orders");
    expect(drop).not.toHaveBeenCalled();
  });

  it("refuses while a snapshot's YAML watches it, naming the snapshot", async () => {
    await addSnapshot();
    const head = await git(repoDir, ["rev-parse", "HEAD"]);
    await expect(runCommand("dbt.remove", { model: "fct_refunds" }, as(OMAR))).resolves.toEqual({
      ok: false,
      error: {
        code: "conflict",
        message:
          "fct_refunds is read by the snapshots refund_history, so it can't be removed. Change those first.",
      },
    });
    expect(await git(repoDir, ["rev-parse", "HEAD"])).toBe(head);
    expect(drop).not.toHaveBeenCalled();
  });

  it("refuses while a snapshot's YAML in the model folders watches it", async () => {
    await addSnapshot("models");
    const refused = await runCommand("dbt.remove", { model: "fct_refunds" }, as(OMAR));
    expect(refused.ok ? "" : refused.error.message).toContain("the snapshots refund_history");
    expect(drop).not.toHaveBeenCalled();
  });

  it("refuses while a snapshot reads it with a spaced or versioned ref, naming the SQL snapshot's block", async () => {
    await addSnapshot("models", "ref ('fct_refunds', version=1)");
    const file = "transform/snapshots/history.sql";
    await mkdir(join(repoDir, "transform", "snapshots"), { recursive: true });
    await writeFile(
      join(repoDir, file),
      [
        "{% snapshot orders_history %}",
        "select * from {{ ref('fct_orders') }}",
        "{% endsnapshot %}",
        "{%- snapshot refund_rows -%}",
        "select * from {{ ref ( 'fct_refunds', ) }}",
        "{%- endsnapshot -%}",
        "",
      ].join("\n"),
    );
    await commitFile(repoDir, file, { author: OMAR, message: "Watch in SQL" });
    const refused = await runCommand("dbt.remove", { model: "fct_refunds" }, as(OMAR));
    expect(refused.ok ? "" : refused.error.message).toContain(
      "the snapshots refund_history, refund_rows,",
    );
    expect(drop).not.toHaveBeenCalled();
  });

  it("removes the SQL file and only the model's own YAML entry, then drops its table", async () => {
    await writeFile(
      join(repoDir, "transform", "models", "fct_events.sql"),
      "select 1 as event_id\n",
    );
    await git(repoDir, ["add", "."]);
    await git(repoDir, [
      "-c",
      "user.name=S",
      "-c",
      "user.email=s@acme.com",
      "commit",
      "-qm",
      "Add",
    ]);

    const committed: string[] = [];
    drop.mockImplementation(async () => {
      committed.push(await git(repoDir, ["log", "-1", "--format=%s"]));
      return { id: "d-1", status: "queued" };
    });
    await expect(runCommand("dbt.remove", { model: "fct_events" }, as(OMAR))).resolves.toEqual({
      ok: true,
      result: {
        model: "fct_events",
        files: ["transform/models/fct_events.sql", "transform/models/marts.yml"],
        drop: { id: "d-1", status: "queued" },
      },
    });
    expect(drop.mock.calls.map(([job, name]) => [job, name])).toEqual([
      [DROPS.modelTable, "fct_events"],
    ]);
    expect(committed).toEqual(["Remove dbt model fct_events\n"]);
    const yaml = await readFile(join(repoDir, "transform", "models", "marts.yml"), "utf8");
    expect(yaml).not.toContain("fct_events");
    expect(yaml).toContain("  - name: fct_refunds");
    expect(await git(repoDir, ["log", "-1", "--format=%ae %s"])).toBe(
      `${OMAR} Remove dbt model fct_events\n`,
    );
  });

  it("is removed where dbt_model_drop can't start, and says why its table stays", async () => {
    drop.mockRejectedValue(new CommandError("not_set_up", "Dagster has no dbt_model_drop job."));
    await writeFile(
      join(repoDir, "transform", "models", "fct_events.sql"),
      "select 1 as event_id\n",
    );
    await commitFile(repoDir, "transform/models/fct_events.sql", { author: OMAR, message: "Add" });
    await expect(runCommand("dbt.remove", { model: "fct_events" }, as(OMAR))).resolves.toEqual({
      ok: true,
      result: {
        model: "fct_events",
        files: ["transform/models/fct_events.sql", "transform/models/marts.yml"],
        dropProblem: "dbt_model_drop didn't start: Dagster has no dbt_model_drop job.",
      },
    });
    const removed = await git(repoDir, ["rev-parse", "HEAD"]);
    drop.mockResolvedValue({ id: "d-2", status: "queued" });
    await expect(runCommand("dbt.cleanup", { model: "fct_events" }, as(OMAR))).resolves.toEqual({
      ok: true,
      result: { model: "fct_events", drop: { id: "d-2", status: "queued" } },
    });
    expect(drop).toHaveBeenLastCalledWith(
      DROPS.modelTable,
      "fct_events",
      {
        "dipper/started-by": OMAR,
        "dipper/surface": "cli",
      },
      undefined,
    );
    expect(await git(repoDir, ["rev-parse", "HEAD"])).toBe(removed);
  });

  it("lists only removed models with a warehouse relation", async () => {
    const names = ["fct_gone", "fct_leftover", "fct_restored"];
    for (const model of names) {
      const file = `transform/models/${model}.sql`;
      await writeFile(join(repoDir, file), "select 1 as event_id\n");
      await commitFile(repoDir, file, { author: OMAR, message: "Add" });
      expect((await runCommand("dbt.remove", { model }, as(OMAR))).ok).toBe(true);
    }
    await writeFile(join(repoDir, "transform/models/fct_restored.sql"), "select 1 as event_id\n");
    vi.mocked(existingDbtModels).mockResolvedValueOnce(["fct_leftover"]);
    await expect(runCommand("dbt.cleanup.list", {}, as(OMAR))).resolves.toEqual({
      ok: true,
      result: ["fct_leftover"],
    });
    expect(vi.mocked(existingDbtModels).mock.lastCall?.[1]).toEqual(["fct_gone", "fct_leftover"]);
  });

  it("refuses cleanup for a viewer", async () => {
    await expect(
      runCommand("dbt.cleanup", { model: "fct_events" }, as("sam@acme.com")),
    ).resolves.toMatchObject({
      ok: false,
      error: { code: "forbidden" },
    });
    expect(drop).not.toHaveBeenCalled();
  });

  it("does not clean up tables that never had a committed model", async () => {
    await expect(
      runCommand("dbt.cleanup", { model: "fct_nothing" }, as(OMAR)),
    ).resolves.toMatchObject({
      ok: false,
      error: { code: "not_found" },
    });
    expect(drop).not.toHaveBeenCalled();
  });

  it("does not clean up a removed model while another model reads it or after restoration", async () => {
    await writeFile(join(repoDir, SQL), "select 1 as refund_id\n");
    await commitFile(repoDir, SQL, { author: OMAR, message: "Add" });
    await runCommand("dbt.remove", { model: "fct_refunds" }, as(OMAR));
    drop.mockClear();
    await addReader();
    const cleanup = async () => runCommand("dbt.cleanup", { model: "fct_refunds" }, as(OMAR));
    const blocked = await cleanup();
    expect(blocked.ok ? undefined : blocked.error.code).toBe("conflict");
    expect(blocked.ok ? "" : blocked.error.message).toContain("fct_refund_days");
    await writeFile(join(repoDir, SQL), "select 1 as refund_id\n");
    const restored = await cleanup();
    expect(restored.ok ? undefined : restored.error.code).toBe("conflict");
    expect(restored.ok ? "" : restored.error.message).toContain("still has");
    expect(drop).not.toHaveBeenCalled();
  });

  it("does not clean up or list a removed model while a snapshot's YAML watches it", async () => {
    await writeFile(join(repoDir, SQL), "select 1 as refund_id\n");
    await commitFile(repoDir, SQL, { author: OMAR, message: "Add" });
    expect((await runCommand("dbt.remove", { model: "fct_refunds" }, as(OMAR))).ok).toBe(true);
    drop.mockClear();
    await addSnapshot();
    await expect(runCommand("dbt.cleanup", { model: "fct_refunds" }, as(OMAR))).resolves.toEqual({
      ok: false,
      error: {
        code: "conflict",
        message:
          "fct_refunds is read by the snapshots refund_history, so its table stays. Change those first.",
      },
    });
    vi.mocked(existingDbtModels).mockResolvedValueOnce(["fct_refunds"]);
    await expect(runCommand("dbt.cleanup.list", {}, as(OMAR))).resolves.toEqual({
      ok: true,
      result: [],
    });
    expect(drop).not.toHaveBeenCalled();
  });

  it("removes an existing model whose SQL contains Jinja", async () => {
    await writeFile(
      join(repoDir, "transform", "models", "fct_events.sql"),
      "{% set x = 1 %}\n{{ config(materialized='incremental') }}\nselect {{ x }} as event_id\n",
    );
    await commitFile(repoDir, "transform/models/fct_events.sql", { author: OMAR, message: "Add" });
    await expect(runCommand("dbt.remove", { model: "fct_events" }, as(OMAR))).resolves.toEqual({
      ok: true,
      result: {
        model: "fct_events",
        files: ["transform/models/fct_events.sql", "transform/models/marts.yml"],
        drop: { id: "d-1", status: "queued" },
      },
    });
  });

  it("says when the project has no such model", async () => {
    await expect(
      runCommand("dbt.remove", { model: "fct_nothing" }, as(OMAR)),
    ).resolves.toMatchObject({
      ok: false,
      error: { code: "not_found" },
    });
  });
});
