// draft.discard of a dbt model's or a pipe's draft takes its checks with it
// (concept/data-stack.md#changing-dbt-models, concept/connectors.md#the-check): a check of the
// draft still queued or running stops first, then the branch its checks committed to is deleted,
// and Pipelines' drop job deletes the scratch build they left. Other drafts' branches stay.
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Context } from "../command.ts";
import type { DbtCheck, DbtChecks } from "../dbt/checks.ts";
import type { DbtDraftBody } from "../dbt/draft.ts";
import { memoryDrafts } from "../drafts/store.ts";
import { DROPS, type Drops } from "../loads/drop-runner.ts";
import { CommandError } from "../errors.ts";
import type { LoadRun } from "../loads/runner.ts";
import type { PipeCheck, PipeChecks } from "../pipes/checks.ts";
import type { PipeDraftBody } from "../pipes/draft.ts";
import { runCommand } from "../registry.ts";
import { git } from "../repo/git.ts";
import type { Runs } from "../dagster/run-reader.ts";
import { repoWithMarts } from "../test/cube-repo.ts";
import { HELPDESK } from "../test/pipes.ts";
import { contextIn } from "./client-repo.ts";

const CUBE = { apiUrl: "http://127.0.0.1:1", secret: "test" };
const OMAR = "omar@acme.com"; // a developer
const CONTRACT = {
  client_yaml: { cadences: ["daily"], lanes: {}, settings: { sources: ["klaviyo"] } },
  startable_jobs: { by_source: {} },
  secrets_folder: { files: { klaviyo: "klaviyo.json" }, forms: {} },
};

const REFUNDS = {
  model: "fct_refunds",
  description: "One row per refund.",
  sql: "select refund_id from {{ source('shopify', 'refunds') }}",
  columns: [
    { name: "refund_id", description: "The refund.", type: "bigint", pii: false, unique: true },
  ],
};
const BRANCH = "dipper/dbt-check/fct_refunds";
const OTHER = "dipper/dbt-check/fct_orders";
const PIPE_BRANCH = "dipper/source-check/helpdesk";

const dbtCheck = (run: LoadRun): DbtCheck => ({ run, version: 1, problems: [], nodes: [] });
const pipeCheck = (run: LoadRun, version = 1): PipeCheck => ({
  run,
  version,
  hosts: [],
  tables: [],
});

let repoDir: string;
let contract: string;
let checks: {
  start: ReturnType<typeof vi.fn<DbtChecks["start"]>>;
  latest: ReturnType<typeof vi.fn<DbtChecks["latest"]>>;
  rules: {
    start: ReturnType<typeof vi.fn<DbtChecks["start"]>>;
    latest: ReturnType<typeof vi.fn<DbtChecks["latest"]>>;
  };
};
let pipeChecks: {
  start: ReturnType<typeof vi.fn<PipeChecks["start"]>>;
  latest: ReturnType<typeof vi.fn<PipeChecks["latest"]>>;
};
let cancel: ReturnType<typeof vi.fn<Runs["cancel"]>>;
let drop: ReturnType<typeof vi.fn<Drops["start"]>>;
let context: Context;

/** The client repo's branches under dipper/, by name. */
async function branches(): Promise<string[]> {
  const listed = await git(repoDir, [
    "for-each-ref",
    "--format=%(refname:short)",
    "refs/heads/dipper",
  ]);
  return listed.split("\n").filter((each) => each !== "");
}

/** Runs a command the test's setup needs. */
async function mustRun(name: string, input: unknown): Promise<void> {
  const outcome = await runCommand(name, input, context);
  if (!outcome.ok) {
    throw new Error(outcome.error.message);
  }
}

beforeEach(async () => {
  repoDir = await repoWithMarts();
  const folder = await mkdtemp(join(tmpdir(), "dipper-draft-checks-"));
  contract = join(folder, "contract.json");
  await writeFile(contract, JSON.stringify(CONTRACT));
  checks = {
    start: vi.fn<DbtChecks["start"]>().mockResolvedValue({ id: "c-1", status: "succeeded" }),
    latest: vi.fn<DbtChecks["latest"]>().mockResolvedValue(undefined),
    rules: {
      start: vi.fn<DbtChecks["start"]>(),
      latest: vi.fn<DbtChecks["latest"]>().mockResolvedValue(undefined),
    },
  };
  pipeChecks = {
    start: vi.fn<PipeChecks["start"]>(),
    latest: vi.fn<PipeChecks["latest"]>().mockResolvedValue(undefined),
  };
  cancel = vi.fn<Runs["cancel"]>().mockResolvedValue({ canceled: true });
  drop = vi.fn<Drops["start"]>().mockResolvedValue({ id: "d-1", status: "queued" });
  context = {
    ...contextIn(repoDir, OMAR, CUBE),
    draftStores: {
      dbt: memoryDrafts<DbtDraftBody>(),
      "source.pipe": memoryDrafts<PipeDraftBody>(),
    },
    dbtChecks: checks,
    pipeChecks,
    sources: { contract, settingsDir: join(folder, "settings") },
    runs: { active: vi.fn(), get: vi.fn(), history: vi.fn(), logs: vi.fn(), cancel },
    drops: { start: drop },
  };
  await mustRun("dbt.draft", REFUNDS);
  await mustRun("draft.check", { kind: "dbt", name: "fct_refunds", version: 1 });
  await git(repoDir, ["branch", OTHER]);
});

const discard = async (kind: string, name: string, version = 1) =>
  runCommand("draft.discard", { kind, name, version }, context);

/** What the drops started: each job, with the name it was given. */
const dropped = () => drop.mock.calls.map(([{ job }, name]) => [job, name]);

describe("draft.discard of a dbt model's draft", () => {
  it("deletes its check branch and leaves other drafts' branches", async () => {
    checks.latest.mockResolvedValue(dbtCheck({ id: "c-1", status: "succeeded" }));
    expect(await branches()).toEqual([OTHER, BRANCH]);
    expect(await discard("dbt", "fct_refunds")).toMatchObject({ ok: true });
    expect(await branches()).toEqual([OTHER]);
    expect(cancel).not.toHaveBeenCalled();
  });

  it("has dbt_check_drop delete its scratch build, by the name its checks built it under", async () => {
    expect(await discard("dbt", "fct_refunds")).toMatchObject({ ok: true });
    expect(drop).toHaveBeenCalledExactlyOnceWith(
      DROPS.dbtScratch,
      "fct_refunds",
      { "dipper/started-by": OMAR, "dipper/surface": "cli" },
      undefined,
    );
  });

  it("is discarded where Dagster has no drop job", async () => {
    drop.mockRejectedValue(new CommandError("not_set_up", "Dagster has no dbt_check_drop job."));
    expect(await discard("dbt", "fct_refunds")).toMatchObject({
      ok: true,
      result: {
        name: "fct_refunds",
        dropProblem: "dbt_check_drop didn't start: Dagster has no dbt_check_drop job.",
      },
    });
    expect(await runCommand("draft.list", { kind: "dbt" }, context)).toEqual({
      ok: true,
      result: [],
    });
  });

  it("is discarded where there is no Dagster to drop its scratch build", async () => {
    const { drops: _none, ...without } = context;
    context = without;
    const discarded = await discard("dbt", "fct_refunds");
    expect(discarded).toMatchObject({ ok: true, result: { version: 1 } });
    expect(JSON.stringify(discarded)).toContain("dbt_check_drop didn't start: There is no Dagster");
    expect(await branches()).toEqual([OTHER]);
  });

  it("says nothing was left behind once the drop starts", async () => {
    const discarded = await discard("dbt", "fct_refunds");
    expect(discarded).toMatchObject({ ok: true });
    expect(JSON.stringify(discarded)).not.toContain("dropProblem");
  });

  it("is discarded, and says its branch stays, when git won't delete the branch", async () => {
    await writeFile(join(repoDir, `.git/refs/heads/${BRANCH}.lock`), "");
    const discarded = await discard("dbt", "fct_refunds");
    expect(discarded).toMatchObject({ ok: true });
    expect(JSON.stringify(discarded)).toContain(`The check's branch ${BRANCH} wasn't deleted`);
    expect(drop).toHaveBeenCalledOnce();
    expect(await runCommand("draft.list", { kind: "dbt" }, context)).toEqual({
      ok: true,
      result: [],
    });
  });

  it("stops its checks still queued or running first", async () => {
    checks.latest.mockResolvedValue(dbtCheck({ id: "c-2", status: "running" }));
    checks.rules.latest.mockResolvedValue(dbtCheck({ id: "r-1", status: "queued" }));
    const seen: string[][] = [];
    cancel.mockImplementation(async () => {
      seen.push(await branches());
      return { canceled: true };
    });
    expect(await discard("dbt", "fct_refunds")).toMatchObject({ ok: true });
    expect(cancel.mock.calls.map(([id]) => id)).toEqual(["c-2", "r-1"]);
    expect(seen).toEqual([
      [OTHER, BRANCH],
      [OTHER, BRANCH],
    ]);
    expect(await branches()).toEqual([OTHER]);
  });

  it("keeps the draft and its branch when Dagster won't stop its check", async () => {
    checks.latest.mockResolvedValue(dbtCheck({ id: "c-2", status: "running" }));
    cancel.mockResolvedValue({ canceled: false, reason: "the run already ended" });
    const refused = await discard("dbt", "fct_refunds");
    expect(refused).toMatchObject({ ok: false, error: { code: "upstream" } });
    expect(JSON.stringify(refused)).toContain("run c-2, so the draft stays");
    expect(await branches()).toEqual([OTHER, BRANCH]);
    expect(await runCommand("draft.list", { kind: "dbt" }, context)).toMatchObject({
      result: [{ name: "fct_refunds" }],
    });
  });

  it("stops nothing for a version the person didn't read", async () => {
    checks.latest.mockResolvedValue(dbtCheck({ id: "c-2", status: "running" }));
    expect(await discard("dbt", "fct_refunds", 2)).toMatchObject({
      ok: false,
      error: { code: "conflict" },
    });
    expect(cancel).not.toHaveBeenCalled();
    expect(drop).not.toHaveBeenCalled();
    expect(await branches()).toEqual([OTHER, BRANCH]);
  });
});

describe("draft.discard of a pipe's draft", () => {
  beforeEach(async () => {
    await mustRun("source.pipe.draft", HELPDESK);
    // What draft.check commits the draft on.
    await git(repoDir, ["branch", PIPE_BRANCH]);
  });

  it("stops its check still running, then deletes its branch and its scratch dataset", async () => {
    pipeChecks.latest.mockResolvedValue(pipeCheck({ id: "p-1", status: "running" }));
    expect(await discard("source.pipe", "helpdesk")).toMatchObject({ ok: true });
    expect(cancel).toHaveBeenCalledWith("p-1", undefined);
    expect(await branches()).toEqual([OTHER, BRANCH]);
    expect(dropped()).toEqual([["source_check_drop", "helpdesk"]]);
  });

  it("says why its scratch dataset stays when source_check_drop doesn't start", async () => {
    drop.mockRejectedValue(new CommandError("upstream", "Dagster didn't answer."));
    expect(await discard("source.pipe", "helpdesk")).toMatchObject({
      ok: true,
      result: { dropProblem: "source_check_drop didn't start: Dagster didn't answer." },
    });
  });

  it("leaves a check of the pipe as published running", async () => {
    pipeChecks.latest.mockResolvedValue(pipeCheck({ id: "p-0", status: "running" }, 0));
    expect(await discard("source.pipe", "helpdesk")).toMatchObject({ ok: true });
    expect(cancel).not.toHaveBeenCalled();
    expect(await branches()).toEqual([OTHER, BRANCH]);
  });
});
