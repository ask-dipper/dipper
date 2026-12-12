import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Context } from "../command.ts";
import type { DbtCheck, DbtChecks } from "../dbt/checks.ts";
import type { DbtDraftBody } from "../dbt/draft.ts";
import type { SnapshotDraftBody } from "../dbt/snapshot.ts";
import { memoryDrafts } from "../drafts/store.ts";
import { DROPS, type Drops } from "../loads/drop-runner.ts";
import type { LoadRunner } from "../loads/runner.ts";
import { runCommand } from "../registry.ts";
import { git } from "../repo/git.ts";
import { repoWithMarts } from "../test/cube-repo.ts";
import { contextIn } from "./client-repo.ts";
import { SNAPSHOT_NOTES } from "./dbt-snapshot.ts";
import { snapshotRemoveSummary } from "../dbt/snapshot-history.ts";

const CUBE = { apiUrl: "http://127.0.0.1:1", secret: "test" };
const OMAR = "omar@acme.com";
const NAME = "dim_items_history";
const FILE = `transform/snapshots/${NAME}.yml`;

/** A made-up model whose YAML describes each column, but gives price no pii decision. */
const ITEMS = `models:
  - name: dim_items
    description: One row per item.
    columns:
      - { name: item_id, description: The item., config: { meta: { pii: false } } }
      - { name: category, description: Where the item is shelved., config: { meta: { pii: false } } }
      - { name: price, description: What the item costs. }
`;

const DRAFT = {
  snapshot: NAME,
  description: "Each version of an item's category and price.",
  watches: { ref: "dim_items" },
  key: "item_id",
  checkCols: ["category", "price"],
  columns: [{ name: "price", description: "What the item costs.", pii: false }],
};

const EXPECTED = `snapshots:
  - name: dim_items_history
    description: Each version of an item's category and price.
    relation: ref('dim_items')
    config:
      schema: snapshots
      unique_key: item_id
      strategy: check
      check_cols: [category, price]
      hard_deletes: ignore
    columns:
      - name: item_id
        description: The item.
        config: { meta: { pii: false } }
        data_tests:
          - unique:
              config:
                where: dbt_valid_to is null
      - name: category
        description: Where the item is shelved.
        config: { meta: { pii: false } }
      - name: price
        description: What the item costs.
        config: { meta: { pii: false } }
      - name: dbt_scd_id
        description: Names one version of one record. dbt makes it.
        config: { meta: { pii: false } }
        data_tests: [unique]
      - name: dbt_updated_at
        description: When the build that recorded this version ran. dbt sets it.
        config: { meta: { pii: false } }
      - name: dbt_valid_from
        description: "When a build first saw this version: not when the change was made, which can be earlier."
        config: { meta: { pii: false } }
      - name: dbt_valid_to
        description: When a build first saw the next version, so this one ended. Empty for the version
          current now.
        config: { meta: { pii: false } }
`;

const RUN = { id: "r-1", status: "succeeded" as const };
const passed = (version: number, commit?: string): DbtCheck => ({
  run: RUN,
  version,
  failed: 0,
  problems: [],
  nodes: [],
  ...(commit === undefined ? {} : { commit }),
});

let repoDir: string;
let snapshots: ReturnType<typeof memoryDrafts<SnapshotDraftBody>>;
let models: ReturnType<typeof memoryDrafts<DbtDraftBody>>;
let checks: {
  start: ReturnType<typeof vi.fn<DbtChecks["start"]>>;
  latest: ReturnType<typeof vi.fn<DbtChecks["latest"]>>;
  rules: DbtChecks["rules"];
};
let loads: { start: ReturnType<typeof vi.fn<LoadRunner["start"]>> };
let drop: ReturnType<typeof vi.fn<Drops["start"]>>;

const commit = async (message: string): Promise<void> => {
  await git(repoDir, ["add", "."]);
  await git(repoDir, [
    "-c",
    "user.name=S",
    "-c",
    "user.email=s@acme.com",
    "commit",
    "-qm",
    message,
  ]);
};

beforeEach(async () => {
  repoDir = await repoWithMarts();
  await writeFile(join(repoDir, "transform", "models", "items.yml"), ITEMS);
  await commit("Add items");
  snapshots = memoryDrafts<SnapshotDraftBody>();
  models = memoryDrafts<DbtDraftBody>();
  checks = {
    start: vi.fn<DbtChecks["start"]>().mockResolvedValue(RUN),
    latest: vi.fn<DbtChecks["latest"]>(),
    rules: { start: vi.fn<DbtChecks["start"]>(), latest: vi.fn<DbtChecks["latest"]>() },
  };
  loads = {
    start: vi.fn<LoadRunner["start"]>().mockResolvedValue({ id: "b-1", status: "queued" }),
  };
  drop = vi.fn<Drops["start"]>().mockResolvedValue({ id: "d-1", status: "queued" });
});

const as = (email: string): Context => ({
  ...contextIn(repoDir, email, CUBE),
  draftStores: { dbt: models, "dbt.snapshot": snapshots },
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

const draft = async (input: object = DRAFT) => runCommand("dbt.snapshot.draft", input, as(OMAR));
const messageOf = (outcome: Awaited<ReturnType<typeof draft>>): string =>
  outcome.ok ? "" : outcome.error.message;

/** Publishes the snapshot as it is drafted, after a passed check of it. */
async function publishDraft() {
  await draft();
  await runCommand("draft.check", { kind: "dbt.snapshot", name: NAME, version: 1 }, as(OMAR));
  const checked = (await git(repoDir, ["rev-parse", `dipper/dbt-check/${NAME}`])).trim();
  checks.latest.mockResolvedValue(passed(1, checked));
  return runCommand("draft.publish", { kind: "dbt.snapshot", name: NAME, version: 1 }, as(OMAR));
}

describe("dbt.snapshot.draft", () => {
  it("writes the snapshot's YAML with the watched table's descriptions and dbt's own columns", async () => {
    const outcome = await draft();
    expect(outcome).toEqual({
      ok: true,
      result: {
        snapshot: NAME,
        changes: false,
        files: [{ file: FILE, text: EXPECTED }],
        version: 1,
      },
    });
    expect((await snapshots.get(NAME)).draft?.definition).toEqual(DRAFT);
  });

  it("refuses a column the watched table's YAML leaves without a pii decision, naming it", async () => {
    const outcome = await draft({ ...DRAFT, columns: undefined });
    expect(outcome).toMatchObject({ ok: false, error: { code: "invalid_input" } });
    expect(messageOf(outcome)).toContain("pii decision: price.");
    expect((await snapshots.get(NAME)).draft).toBeUndefined();
  });

  it("watches a declared source table with source(), taking its columns from the source's YAML", async () => {
    const sources = `sources:\n  - name: sheets\n    tables:\n      - name: prices\n        columns:\n          - { name: sku, description: The SKU., config: { meta: { pii: false } } }\n          - { name: price, description: The list price., config: { meta: { pii: false } } }\n`;
    await writeFile(join(repoDir, "transform", "models", "sources.yml"), sources);
    const watched = {
      ...DRAFT,
      watches: { source: "sheets", table: "prices" },
      key: "sku",
      checkCols: ["price"],
      columns: undefined,
    };
    const outcome = await draft(watched);
    const text = outcome.ok ? JSON.stringify(outcome.result) : messageOf(outcome);
    expect(text).toContain("relation: source('sheets', 'prices')");
    expect(text).toContain("description: The list price.");
  });

  it("refuses a key or a column to compare the watched table doesn't have", async () => {
    const outcome = await draft({ ...DRAFT, checkCols: ["category", "colour"] });
    expect(outcome).toMatchObject({ ok: false, error: { code: "invalid_input" } });
    expect(messageOf(outcome)).toContain(": colour.");
  });

  it("refuses a model's name, and a model's draft can't take a snapshot's", async () => {
    const outcome = await draft({ ...DRAFT, snapshot: "fct_refunds" });
    expect(outcome).toMatchObject({ ok: false, error: { code: "invalid_input" } });
    expect(messageOf(outcome)).toContain("dbt names every model, snapshot, and seed apart");

    await draft();
    const model = {
      model: NAME,
      description: "Items.",
      sql: "select item_id from {{ ref('dim_items') }}",
      columns: [{ name: "item_id", description: "The item.", type: "bigint", pii: false }],
    };
    const refused = await runCommand("dbt.draft", model, as(OMAR));
    expect(refused).toMatchObject({ ok: false, error: { code: "invalid_input" } });
    expect(messageOf(refused)).toContain("dbt snapshot's draft");
  });

  it("refuses changing a published snapshot's key, but lets its columns to compare change", async () => {
    await mkdir(join(repoDir, "transform", "snapshots"), { recursive: true });
    await writeFile(join(repoDir, FILE), EXPECTED);
    await commit("Add the snapshot");

    const rekeyed = await draft({ ...DRAFT, key: "category" });
    expect(rekeyed).toMatchObject({ ok: false, error: { code: "invalid_input" } });
    expect(messageOf(rekeyed)).toContain('keeps its key, "item_id"');
    expect(messageOf(rekeyed)).toContain("Make a new snapshot under another name");

    const narrowed = await draft({ ...DRAFT, checkCols: ["price"] });
    expect(narrowed).toMatchObject({ ok: true, result: { changes: true } });
    const text = narrowed.ok ? JSON.stringify(narrowed.result) : "";
    expect(text).toContain("check_cols: [price]");
  });
});

describe("draft.check", () => {
  it("commits the draft on its own branch and starts Pipelines' check in a scratch namespace", async () => {
    await draft();
    const started = await runCommand(
      "draft.check",
      { kind: "dbt.snapshot", name: NAME, version: 1 },
      as(OMAR),
    );
    const branch = (await git(repoDir, ["rev-parse", `dipper/dbt-check/${NAME}`])).trim();
    expect(started).toEqual({ ok: true, result: { run: RUN, commit: branch, version: 1 } });
    expect(checks.start).toHaveBeenCalledWith(
      {
        ref: branch,
        name: NAME,
        tags: {
          "dipper/dbt-draft": NAME,
          "dipper/dbt-draft-version": "1",
          "dipper/started-by": OMAR,
          "dipper/surface": "cli",
        },
      },
      undefined,
    );
    expect(await git(repoDir, ["show", `${branch}:${FILE}`])).toBe(EXPECTED);
  });
});

describe("draft.preview of a dbt snapshot", () => {
  it("shows the file, its check, and when the snapshot records", async () => {
    await draft();
    checks.latest.mockResolvedValue(passed(1));
    const preview = await runCommand(
      "draft.preview",
      { kind: "dbt.snapshot", name: NAME },
      as(OMAR),
    );
    expect(preview).toEqual({
      ok: true,
      result: {
        snapshot: NAME,
        changes: false,
        version: 1,
        files: [{ file: FILE, text: EXPECTED }],
        readers: { models: [], cubes: [] },
        check: { ...passed(1), current: true },
        notes: [...SNAPSHOT_NOTES],
      },
    });
  });
});

describe("draft.publish of a dbt snapshot", () => {
  it("refuses without a passed check of this version, and commits nothing", async () => {
    await draft();
    checks.latest.mockResolvedValue(undefined);
    const head = await git(repoDir, ["rev-parse", "HEAD"]);
    const refused = await runCommand(
      "draft.publish",
      { kind: "dbt.snapshot", name: NAME, version: 1 },
      as(OMAR),
    );
    expect(refused).toMatchObject({ ok: false, error: { code: "conflict" } });
    expect(messageOf(refused)).toContain("draft.check");
    expect(await git(repoDir, ["rev-parse", "HEAD"])).toBe(head);
  });

  it("commits the file as the person, clears the draft, and starts dbt_build", async () => {
    expect(await publishDraft()).toEqual({
      ok: true,
      result: { snapshot: NAME, files: [FILE], build: { id: "b-1", status: "queued" } },
    });
    expect(await git(repoDir, ["log", "-1", "--format=%ae %s"])).toBe(
      `${OMAR} Publish dbt snapshot ${NAME}\n`,
    );
    expect(await readFile(join(repoDir, FILE), "utf8")).toBe(EXPECTED);
    expect((await snapshots.get(NAME)).draft).toBeUndefined();
    expect(drop).toHaveBeenCalledWith(DROPS.dbtScratch, NAME, expect.anything(), undefined);
    expect(loads.start).toHaveBeenCalledWith(
      {
        load: "dbt_build",
        settings: {},
        tags: {
          "dipper/started-by": OMAR,
          "dipper/surface": "cli",
          "dipper/published-dbt-snapshot": NAME,
        },
      },
      undefined,
    );
  });
});

describe("dbt.snapshot.remove", () => {
  beforeEach(async () => {
    const published = await publishDraft();
    if (!published.ok) {
      throw new Error(published.error.message);
    }
    drop.mockClear();
  });

  it("refuses while a model reads it, naming the model", async () => {
    await writeFile(
      join(repoDir, "transform", "models", "fct_item_changes.sql"),
      `select item_id from {{ ref('${NAME}') }}\n`,
    );
    await commit("Read the snapshot");
    const refused = await runCommand("dbt.snapshot.remove", { snapshot: NAME }, as(OMAR));
    expect(refused).toMatchObject({ ok: false, error: { code: "conflict" } });
    expect(messageOf(refused)).toContain("fct_item_changes");
    expect(drop).not.toHaveBeenCalled();
  });

  it("removes its file as the person, then has Pipelines delete its table", async () => {
    expect(await runCommand("dbt.snapshot.remove", { snapshot: NAME }, as(OMAR))).toEqual({
      ok: true,
      result: { snapshot: NAME, files: [FILE], drop: { id: "d-1", status: "queued" } },
    });
    expect(await git(repoDir, ["log", "-1", "--format=%ae %s"])).toBe(
      `${OMAR} Remove dbt snapshot ${NAME}\n`,
    );
    await expect(readFile(join(repoDir, FILE), "utf8")).rejects.toThrow();
    expect(drop).toHaveBeenCalledWith(DROPS.modelTable, NAME, expect.anything(), undefined);
  });

  it("says, when the warehouse can't be read, that the history exists nowhere else", async () => {
    await expect(snapshotRemoveSummary(as(OMAR), NAME)).resolves.toBe(
      `Dipper couldn't read ${NAME}'s history or count its rows. Its history exists nowhere else, so removing it deletes it for good.`,
    );
  });
});

describe("existing SQL snapshots", () => {
  const file = "transform/snapshots/items.sql";
  const original = `{% snapshot ${NAME} %}
{{ config(unique_key='item_id', strategy='check', check_cols=['category']) }}
select * from {{ ref('dim_items') }}
{% endsnapshot %}`;
  const edit = { snapshot: NAME, checkCols: ["category", "price"] };
  const target = { kind: "dbt.snapshot", name: NAME, version: 1 };

  beforeEach(async () => {
    await mkdir(join(repoDir, "transform/snapshots"), { recursive: true });
    await writeFile(join(repoDir, file), original);
    await commit("Add a SQL snapshot");
  });

  it("keeps the query and history key through check and publish", async () => {
    const who = as(OMAR);
    await expect(runCommand("dbt.snapshot.get", { snapshot: NAME }, who)).resolves.toMatchObject({
      ok: true,
      result: { file, text: original },
    });
    await expect(runCommand("dbt.snapshot.edit", edit, who)).resolves.toMatchObject({
      ok: true,
      result: { version: 1 },
    });
    await expect(runCommand("dbt.snapshot.get", { snapshot: NAME }, who)).resolves.toMatchObject({
      ok: true,
      result: { draft: { version: 1, checkCols: edit.checkCols } },
    });
    expect(await readFile(join(repoDir, file), "utf8")).toBe(original);
    await expect(runCommand("draft.check", target, who)).resolves.toMatchObject({ ok: true });
    const checked = (await git(repoDir, ["rev-parse", `dipper/dbt-check/${NAME}`])).trim();
    checks.latest.mockResolvedValue(passed(1, checked));
    await expect(runCommand("draft.publish", target, who)).resolves.toMatchObject({ ok: true });
    expect(await readFile(join(repoDir, file), "utf8")).toBe(
      original.replace("['category']", JSON.stringify(edit.checkCols)),
    );
  });

  it("refuses shadow YAML, unread drafts and concurrent file edits", async () => {
    const who = as(OMAR);
    expect(messageOf(await draft())).toContain("dbt.snapshot.edit");
    await runCommand("dbt.snapshot.edit", edit, who);
    await expect(runCommand("dbt.snapshot.edit", edit, who)).resolves.toMatchObject({
      ok: false,
      error: { code: "conflict" },
    });
    await writeFile(join(repoDir, file), `${original}\n`);
    await expect(
      runCommand("dbt.snapshot.edit", { ...edit, version: 1 }, who),
    ).resolves.toMatchObject({ ok: false, error: { code: "conflict" } });
    await expect(
      runCommand("draft.preview", { kind: target.kind, name: NAME }, who),
    ).resolves.toMatchObject({ ok: false, error: { code: "conflict" } });
  });

  it("refuses to replace an open SQL draft after its declaration is renamed", async () => {
    await runCommand("dbt.snapshot.edit", edit, as(OMAR));
    await writeFile(join(repoDir, file), original.replace(NAME, "other_history"));
    expect(messageOf(await draft({ ...DRAFT, version: 1 }))).toContain("SQL draft");
  });

  it("refuses a second declaration in model YAML", async () => {
    await writeFile(join(repoDir, "transform/models/other.yml"), EXPECTED);
    await expect(runCommand("dbt.snapshot.edit", edit, as(OMAR))).resolves.toMatchObject({
      ok: false,
      error: { code: "invalid_input" },
    });
  });

  it("refuses dynamic comparison lists and shared files", async () => {
    for (const source of [
      original.replace("['category']", "cols"),
      `${original}\n${original.replace(NAME, "another")}`,
    ]) {
      await writeFile(join(repoDir, file), source);
      await expect(runCommand("dbt.snapshot.edit", edit, as(OMAR))).resolves.toMatchObject({
        ok: false,
        error: { code: "invalid_input" },
      });
    }
  });
});
