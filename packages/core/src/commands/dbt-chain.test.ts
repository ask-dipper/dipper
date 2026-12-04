// A dbt draft goes with the open drafts of the models it reads (concept/data-stack.md#changing-dbt-models):
// they are checked, previewed, and published together, in one commit.
import { stat } from "node:fs/promises";
import Type from "typebox";
import { Value } from "typebox/value";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Context, Envelope } from "../command.ts";
import type { DbtCheck, DbtChecks } from "../dbt/checks.ts";
import type { DbtDraftBody } from "../dbt/draft.ts";
import { memoryDrafts } from "../drafts/store.ts";
import type { Drops } from "../loads/drop-runner.ts";
import type { LoadRunner } from "../loads/runner.ts";
import { runCommand } from "../registry.ts";
import { git } from "../repo/git.ts";
import { lockFileFor } from "../repo/lock.ts";
import { repoWithMarts } from "../test/cube-repo.ts";
import { contextIn } from "./client-repo.ts";
import { dbtDraftSummary } from "../dbt/summary.ts";

const CUBE = { apiUrl: "http://127.0.0.1:1", secret: "test" };
const OMAR = "omar@acme.com";
const Drafted = Type.Object({
  files: Type.Array(Type.Object({ file: Type.String(), text: Type.String() })),
});
const RUN = { id: "r-1", status: "succeeded" as const };

const column = (name: string) => ({
  name,
  description: `The ${name}.`,
  type: "bigint",
  pii: false,
});

/** A change to fct_refunds, which marts.yml describes. */
const REFUNDS = {
  model: "fct_refunds",
  description: "One row per refund, renamed.",
  sql: "select refund_id from {{ source('shopify', 'refunds') }}",
  columns: [{ ...column("refund_id"), unique: true as const }],
};

/** A new model on top of the drafted fct_refunds. */
const WEEKS = {
  model: "fct_refund_weeks",
  description: "One row per refund week.",
  sql: "select refund_id as week from {{ ref('fct_refunds') }}",
  columns: [column("week")],
};

let repoDir: string;
let drafts: ReturnType<typeof memoryDrafts<DbtDraftBody>>;
let checks: {
  start: ReturnType<typeof vi.fn<DbtChecks["start"]>>;
  latest: ReturnType<typeof vi.fn<DbtChecks["latest"]>>;
  rules: DbtChecks["rules"];
};

beforeEach(async () => {
  repoDir = await repoWithMarts();
  drafts = memoryDrafts<DbtDraftBody>();
  checks = {
    start: vi.fn<DbtChecks["start"]>().mockResolvedValue(RUN),
    latest: vi.fn<DbtChecks["latest"]>(),
    rules: { start: vi.fn<DbtChecks["start"]>(), latest: vi.fn<DbtChecks["latest"]>() },
  };
});

const as = (): Context => ({
  ...contextIn(repoDir, OMAR, CUBE),
  draftStores: { dbt: drafts },
  dbtChecks: checks,
  loads: {
    list: vi.fn(),
    locations: vi.fn(),
    start: vi.fn<LoadRunner["start"]>().mockResolvedValue({ id: "b-1", status: "queued" }),
    switchSchedule: vi.fn(),
    reload: vi.fn(),
  },
  drops: { start: vi.fn<Drops["start"]>().mockResolvedValue({ id: "d-1", status: "queued" }) },
});

const text = (envelope: Envelope): string =>
  envelope.ok ? JSON.stringify(envelope.result) : envelope.error.message;

/** Checks the top draft at the version given, and has its check pass on the commit it made. */
async function checked(model: string, version = 1): Promise<string> {
  expect(
    await runCommand("draft.check", { kind: "dbt", name: model, version }, as()),
  ).toMatchObject({ ok: true });
  const commit = (await git(repoDir, ["rev-parse", `dipper/dbt-check/${model}`])).trim();
  const passed: DbtCheck = { run: RUN, version, failed: 0, problems: [], nodes: [], commit };
  checks.latest.mockResolvedValue(passed);
  return commit;
}

describe("a dbt draft on top of another draft", () => {
  it("goes with the drafts it reads, and writes their files too", async () => {
    await runCommand("dbt.draft", REFUNDS, as());
    const drafted = await runCommand("dbt.draft", WEEKS, as());
    expect(drafted).toMatchObject({
      ok: true,
      result: { with: [{ model: "fct_refunds", version: 1 }] },
    });
    const files = drafted.ok ? JSON.stringify(drafted.result) : "";
    expect(files).toContain('"file":"transform/models/fct_refunds.sql"');
    expect(files).toContain("One row per refund, renamed.");
    expect(files).toContain('"file":"transform/models/marts/fct_refund_weeks.sql"');
  });

  it("writes both into a YAML file they share", async () => {
    await runCommand("dbt.draft", REFUNDS, as());
    const events = {
      ...WEEKS,
      model: "fct_events",
      description: "One row per event, over refunds.",
    };
    const drafted = await runCommand("dbt.draft", events, as());
    const { files } = Value.Parse(Drafted, drafted.ok ? drafted.result : {});
    const shared = files.find(({ file }) => file === "transform/models/marts.yml")?.text;
    expect(shared).toContain("One row per refund, renamed.");
    expect(shared).toContain("One row per event, over refunds.");
  });

  it("is refused when the drafts would read each other", async () => {
    await runCommand("dbt.draft", WEEKS, as());
    const looped = {
      ...REFUNDS,
      sql: "select week as refund_id from {{ ref('fct_refund_weeks') }}",
    };
    await expect(runCommand("dbt.draft", looped, as()).then(text)).resolves.toBe(
      "The draft of fct_refund_weeks reads fct_refunds back, so they would read each other. Change one of them.",
    );
  });

  it("is checked with them, and published with them in one commit", async () => {
    await runCommand("dbt.draft", REFUNDS, as());
    await runCommand("dbt.draft", WEEKS, as());
    const commit = await checked("fct_refund_weeks");
    const shown = await git(repoDir, ["show", "--stat", "--format=", commit]);
    expect(shown).toContain("fct_refunds.sql");
    expect(shown).toContain("fct_refund_weeks.sql");

    await expect(dbtDraftSummary(as(), WEEKS.model, 1)).resolves.toBe(
      `Publishes the dbt model fct_refund_weeks, version 1, in one commit with the drafts of the models it reads: fct_refunds (version 1, last changed by ${OMAR}).`,
    );
    const preview = await runCommand("draft.preview", { kind: "dbt", name: WEEKS.model }, as());
    expect(preview).toMatchObject({ ok: true, result: { with: [{ model: "fct_refunds" }] } });

    const published = await runCommand(
      "draft.publish",
      { kind: "dbt", name: WEEKS.model, version: 1 },
      as(),
    );
    expect(published).toMatchObject({ ok: true });
    await expect(git(repoDir, ["log", "-1", "--format=%s"])).resolves.toBe(
      "Publish dbt model fct_refund_weeks, fct_refunds\n",
    );
    await expect(runCommand("draft.list", { kind: "dbt" }, as())).resolves.toMatchObject({
      ok: true,
      result: [],
    });
  });

  it("removes each draft below at the version it committed, under the same lock as the commit", async () => {
    await runCommand("dbt.draft", REFUNDS, as());
    await runCommand("dbt.draft", WEEKS, as());
    await checked("fct_refund_weeks");
    const { path } = await lockFileFor(repoDir);
    const cleared: unknown[] = [];
    const update = drafts.update.bind(drafts);
    vi.spyOn(drafts, "update").mockImplementation(async (name, expected, next) => {
      const held = await stat(path).then(
        () => true,
        () => false,
      );
      cleared.push([name, expected, held]);
      return update(name, expected, next);
    });

    const published = await runCommand(
      "draft.publish",
      { kind: "dbt", name: WEEKS.model, version: 1 },
      as(),
    );

    expect(published).toMatchObject({ ok: true });
    expect(cleared).toEqual([
      [WEEKS.model, 1, true],
      [REFUNDS.model, 1, true],
    ]);
  });

  it.each([
    ["drafted again", "dbt.draft", { ...REFUNDS, description: "Drafted again after the commit." }],
    ["discarded", "draft.discard", { kind: "dbt", name: REFUNDS.model, version: 1 }],
  ])("is published though a draft below is %s as it finishes", async (_, command, input) => {
    await runCommand("dbt.draft", REFUNDS, as());
    await runCommand("dbt.draft", WEEKS, as());
    await checked("fct_refund_weeks");
    // A colleague changes the draft below while the publish clears the top draft's scratch build.
    let colleague: Promise<unknown> | undefined;
    const drop = vi.fn<Drops["start"]>().mockImplementation(async () => {
      colleague ??= runCommand(command, input, as());
      await colleague;
      return { id: "d-1", status: "queued" };
    });

    const published = await runCommand(
      "draft.publish",
      { kind: "dbt", name: WEEKS.model, version: 1 },
      { ...as(), drops: { start: drop } },
    );

    expect(published).toMatchObject({ ok: true, result: { build: { id: "b-1" } } });
    // What the colleague saved after the commit is theirs to keep: only version 1 was published.
    const kept = command === "dbt.draft" ? [{ name: REFUNDS.model, version: 3 }] : [];
    expect(await drafts.list()).toMatchObject(kept);
    expect(await drafts.list()).toHaveLength(kept.length);
  });

  it("isn't published when a draft below changed after the check", async () => {
    await runCommand("dbt.draft", REFUNDS, as());
    await runCommand("dbt.draft", WEEKS, as());
    await checked("fct_refund_weeks");
    await runCommand("dbt.draft", { ...REFUNDS, description: "Changed again.", version: 1 }, as());
    const published = await runCommand(
      "draft.publish",
      { kind: "dbt", name: WEEKS.model, version: 1 },
      as(),
    );
    expect(text(published)).toContain("against the checked commit");
  });
});
