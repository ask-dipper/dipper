import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "bun:test";
import { rejectionOf } from "../../../../scripts/test/rejection.ts";
import type { Context } from "../command.ts";
import type { DbtCheck, DbtChecks } from "../dbt/checks.ts";
import type { DbtDraftBody } from "../dbt/draft.ts";
import type { SeedDraftBody } from "../dbt/seed.ts";
import { seedFilesOf } from "../dbt/seed-files.ts";
import type { SnapshotDraftBody } from "../dbt/snapshot.ts";
import { memoryDrafts } from "../drafts/store.ts";
import { DROPS, type Drops } from "../loads/drop-runner.ts";
import type { LoadRunner } from "../loads/runner.ts";
import { runCommand } from "../registry.ts";
import { git } from "../repo/git.ts";
import { repoWithMarts } from "../test/cube-repo.ts";
import { contextIn } from "./client-repo.ts";

const CUBE = { apiUrl: "http://127.0.0.1:1", secret: "test" };
const OMAR = "omar@acme.com";
const NAME = "region_targets";
const CSV_FILE = `transform/seeds/${NAME}.csv`;
const YAML_FILE = `transform/seeds/${NAME}.yml`;

/** Made-up targets, pasted as a spreadsheet would copy them: CRLF and a quoted comma. */
const CSV = 'region,target,manager\r\nnorth,100,Ana\r\n"south, east",250,Bo\r\n';
const WRITTEN = 'region,target,manager\nnorth,100,Ana\n"south, east",250,Bo\n';

const COLUMNS = [
  { name: "region", type: "varchar", description: "The sales region.", pii: false },
  { name: "target", type: "decimal(12,2)", description: "The yearly target.", pii: false },
  { name: "manager", type: "varchar", description: "Who manages the region.", pii: true },
];

const DRAFT = {
  seed: NAME,
  description: "One region's yearly sales target.",
  csv: CSV,
  columns: COLUMNS,
  key: ["region"],
};

const EXPECTED = `seeds:
  - name: region_targets
    description: One region's yearly sales target.
    config:
      schema: seeds
      column_types:
        region: varchar
        target: decimal(12,2)
        manager: varchar
    columns:
      - name: region
        description: The sales region.
        data_type: varchar
        config: { meta: { pii: false } }
        data_tests: [unique, not_null]
      - name: target
        description: The yearly target.
        data_type: decimal(12,2)
        config: { meta: { pii: false } }
      - name: manager
        description: Who manages the region.
        data_type: varchar
        config: { meta: { pii: true } }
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
let seeds: ReturnType<typeof memoryDrafts<SeedDraftBody>>;
let models: ReturnType<typeof memoryDrafts<DbtDraftBody>>;
let snapshots: ReturnType<typeof memoryDrafts<SnapshotDraftBody>>;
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
  seeds = memoryDrafts<SeedDraftBody>();
  models = memoryDrafts<DbtDraftBody>();
  snapshots = memoryDrafts<SnapshotDraftBody>();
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
  draftStores: { dbt: models, "dbt.snapshot": snapshots, "dbt.seed": seeds },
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

const draft = async (input: object = DRAFT) => runCommand("dbt.seed.draft", input, as(OMAR));
const messageOf = (outcome: Awaited<ReturnType<typeof draft>>): string =>
  outcome.ok ? "" : outcome.error.message;
const preview = async () => runCommand("draft.preview", { kind: "dbt.seed", name: NAME }, as(OMAR));

/** The seed as published: its CSV and YAML committed. */
async function published(csv: string = WRITTEN, yaml: string = EXPECTED): Promise<void> {
  await mkdir(join(repoDir, "transform", "seeds"), { recursive: true });
  await writeFile(join(repoDir, CSV_FILE), csv);
  await writeFile(join(repoDir, YAML_FILE), yaml);
  await commit("Add the seed");
}

/** Publishes the seed as it is drafted, after a passed check of it. */
async function publishDraft() {
  await draft();
  await runCommand("draft.check", { kind: "dbt.seed", name: NAME, version: 1 }, as(OMAR));
  const checked = (await git(repoDir, ["rev-parse", `dipper/dbt-check/${NAME}`])).trim();
  checks.latest.mockResolvedValue(passed(1, checked));
  return runCommand("draft.publish", { kind: "dbt.seed", name: NAME, version: 1 }, as(OMAR));
}

describe("dbt.seed.edit", () => {
  const edit = async (op: object, version?: number) =>
    runCommand("dbt.seed.edit", { seed: NAME, op, version }, as(OMAR));
  const update = { kind: "update", match: { region: "north" }, values: { target: "120" } };
  it("corrects a published row without changing production or the seed metadata, then adds to that draft", async () => {
    await published();
    expect(await edit(update)).toMatchObject({
      ok: true,
      result: { before: { target: "100" }, after: { target: "120" }, version: 1 },
    });
    expect(
      await edit({ kind: "add", values: { region: "west", target: "300", manager: "Cy" } }, 1),
    ).toMatchObject({ ok: true, result: { version: 2 } });
    const kept = (await seeds.get(NAME)).draft;
    expect(kept?.definition.csv).toBe(`${WRITTEN.replace("north,100", "north,120")}west,300,Cy\n`);
    expect(await readFile(join(repoDir, CSV_FILE), "utf8")).toBe(WRITTEN);
    expect(
      await runCommand("draft.check", { kind: "dbt.seed", name: NAME, version: 2 }, as(OMAR)),
    ).toMatchObject({ ok: true });
    expect(await git(repoDir, ["show", `dipper/dbt-check/${NAME}:${YAML_FILE}`])).toBe(EXPECTED);
    await writeFile(join(repoDir, CSV_FILE), WRITTEN.replace("north,100", "north,99"));
    expect(await preview()).toMatchObject({ ok: false, error: { code: "conflict" } });
  });
  it("does not treat a keyless update selector as a unique constraint", async () => {
    await draft({ ...DRAFT, key: undefined });
    expect(
      await edit({ kind: "update", match: { target: "100" }, values: { target: "250" } }),
    ).toMatchObject({ ok: true });
  });
  it("rejects invalid published metadata before keeping a row draft", async () => {
    await published(WRITTEN, EXPECTED.replace("The sales region.", '""'));
    expect(messageOf(await edit(update))).toContain("description");
    expect((await seeds.get(NAME)).version).toBe(0);
  });
  it("preserves a composite key and additional YAML when the edited draft is published", async () => {
    const { yaml } = await seedFilesOf(repoDir, { ...DRAFT, key: ["region", "target"] });
    const custom = `# Keep this note\n${yaml.text}`;
    await published(WRITTEN, custom);
    const add = { kind: "add", values: { region: "north", target: "300", manager: "Ana" } };
    expect(await edit(add)).toMatchObject({
      ok: true,
      result: { after: { manager: "[personal data]" } },
    });
    expect(messageOf(await edit(add))).toContain("[personal data]");
    expect(messageOf(await edit(add))).not.toContain("Ana");
    expect(await edit(update, 0)).toMatchObject({ ok: false, error: { code: "conflict" } });
    await runCommand("draft.check", { kind: "dbt.seed", name: NAME, version: 1 }, as(OMAR));
    checks.latest.mockResolvedValue(
      passed(1, (await git(repoDir, ["rev-parse", `dipper/dbt-check/${NAME}`])).trim()),
    );
    expect(
      await runCommand("draft.publish", { kind: "dbt.seed", name: NAME, version: 1 }, as(OMAR)),
    ).toMatchObject({ ok: true });
    expect(await readFile(join(repoDir, YAML_FILE), "utf8")).toBe(custom);
    expect(await readFile(join(repoDir, CSV_FILE), "utf8")).toBe(`${WRITTEN}north,300,Ana\n`);
  });
  it("edits a published seed larger than a paste without returning its contents, and refuses personal-data matches", async () => {
    const csv = `region,target,manager\n${Array.from({ length: 2000 }, (_, i) => `r${String(i)},123,Name${String(i)}\n`).join("")}`;
    await published(csv);
    expect(await edit({ ...update, match: { manager: "Name1999" } })).toMatchObject({
      ok: false,
      error: { code: "forbidden" },
    });
    expect(await edit({ ...update, match: { region: "r1999" } })).toMatchObject({
      ok: true,
      result: { before: { target: "123" } },
    });
    const read = await runCommand("draft.get", { kind: "dbt.seed", name: NAME }, as(OMAR));
    expect(read).toMatchObject({ ok: true, result: { table: { rows: 2000, firstRows: [] } } });
    expect(JSON.stringify(read)).not.toContain("Name1999");
  });
  it("requires explicit identity for keyless adds and developer access for all edits", async () => {
    await draft({ ...DRAFT, key: undefined });
    const add = { kind: "add", values: { region: "north", target: "300", manager: "Cy" } };
    expect(messageOf(await edit(add))).toContain("which columns");
    expect(messageOf(await edit({ ...add, identity: ["region"] }))).toContain("already exists");
    expect(
      await runCommand("dbt.seed.edit", { seed: NAME, op: update }, as("sam@acme.com")),
    ).toMatchObject({ ok: false });
    expect((await seeds.get(NAME)).version).toBe(1);
  });
  it("refuses missing, duplicate, colliding, ambiguous and unknown matches without saving", async () => {
    await draft({ ...DRAFT, csv: CSV.replace("250", "100") });
    for (const op of [
      { ...update, match: { region: "absent" } },
      { ...update, match: { target: "100" } },
      { ...update, match: { absent: "" } },
      { ...update, values: { region: "south, east" } },
      { kind: "add", values: { region: "north", target: "999", manager: "X" } },
    ]) {
      expect(await edit(op)).toMatchObject({ ok: false });
    }
    expect((await seeds.get(NAME)).version).toBe(1);
  });
});

describe("dbt.seed.draft", () => {
  it("writes the YAML with each column's type, description, and pii, and sums up the CSV", async () => {
    expect(await draft()).toEqual({
      ok: true,
      result: {
        seed: NAME,
        changes: false,
        files: [{ file: YAML_FILE, text: EXPECTED }],
        table: {
          file: CSV_FILE,
          header: ["region", "target", "manager"],
          firstRows: [
            ["north", "100", "Ana"],
            ["south, east", "250", "Bo"],
          ],
          rows: 2,
          columns: 3,
        },
        version: 1,
      },
    });
    expect((await seeds.get(NAME)).draft?.definition).toEqual(DRAFT);
  });

  it("tests a key of several columns together, and each of them for empty values", async () => {
    const { yaml } = await seedFilesOf(repoDir, { ...DRAFT, key: ["region", "manager"] });
    const { text } = yaml;
    expect(text).toContain(
      "    data_tests:\n      - unique_combination:\n          name: region_targets_unique_key\n          arguments:\n            columns:\n              - region\n              - manager",
    );
    expect(text.match(/data_tests: \[not_null\]/g)).toHaveLength(2);
  });

  it("refuses a header that doesn't match the columns, a ragged row, and CSV over the cap", async () => {
    const swapped = await draft({ ...DRAFT, csv: "target,region,manager\n1,a,b\n" });
    expect(swapped).toMatchObject({ ok: false, error: { code: "invalid_input" } });
    expect(messageOf(swapped)).toContain("in the same order");

    const ragged = await draft({ ...DRAFT, csv: "region,target,manager\nnorth,100\n" });
    expect(messageOf(ragged)).toContain("Row 2 has 2 values");

    const long = `region,target,manager\n${"north,100,Ana\n".repeat(1500)}`;
    expect(messageOf(await draft({ ...DRAFT, csv: long }))).toContain("over 20,000 characters");
    expect((await seeds.get(NAME)).draft).toBeUndefined();
  });

  it("refuses a key that isn't one of its columns", async () => {
    const outcome = await draft({ ...DRAFT, key: ["country"] });
    expect(messageOf(outcome)).toContain("these aren't: country.");
  });

  it("refuses a model's or a snapshot's name, and neither can take a seed's", async () => {
    const model = await draft({ ...DRAFT, seed: "fct_refunds" });
    expect(model).toMatchObject({ ok: false, error: { code: "invalid_input" } });
    expect(messageOf(model)).toContain("is the name of a dbt model,");

    await snapshots.update("dim_items_history", 0, {
      name: "dim_items_history",
      definition: {
        snapshot: "dim_items_history",
        description: "Items over time.",
        watches: { ref: "dim_items" },
        key: "item_id",
        checkCols: ["category"],
      },
      by: OMAR,
      at: "2026-01-01T00:00:00.000Z",
    });
    expect(messageOf(await draft({ ...DRAFT, seed: "dim_items_history" }))).toContain(
      "dbt snapshot's draft",
    );

    await published();
    const asModel = await runCommand(
      "dbt.draft",
      {
        model: NAME,
        description: "Targets.",
        sql: "select 1 as region",
        columns: [{ name: "region", description: "The region.", type: "varchar", pii: false }],
      },
      as(OMAR),
    );
    expect(messageOf(asModel)).toContain("is the name of a dbt seed,");
    const asSnapshot = await runCommand(
      "dbt.snapshot.draft",
      {
        snapshot: NAME,
        description: "Targets over time.",
        watches: { ref: "fct_refunds" },
        key: "region",
        checkCols: ["target"],
      },
      as(OMAR),
    );
    expect(messageOf(asSnapshot)).toContain("is the name of a dbt seed,");
  });

  it("replaces a published seed's whole table in its own files", async () => {
    await published();
    const outcome = await draft({ ...DRAFT, csv: "region,target,manager\nwest,5,Cy\n" });
    expect(outcome).toMatchObject({
      ok: true,
      result: { changes: true, table: { file: CSV_FILE, rows: 1 } },
    });
  });
});

describe("draft.check", () => {
  it("commits both files on the seed's own branch and starts Pipelines' check", async () => {
    await draft();
    const started = await runCommand(
      "draft.check",
      { kind: "dbt.seed", name: NAME, version: 1 },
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
    expect(await git(repoDir, ["show", `${branch}:${CSV_FILE}`])).toBe(WRITTEN);
    expect(await git(repoDir, ["show", `${branch}:${YAML_FILE}`])).toBe(EXPECTED);
  });
});

describe("draft.preview of a dbt seed", () => {
  it("shows a new seed's YAML, its CSV's first rows, its readers, and its check", async () => {
    await draft();
    checks.latest.mockResolvedValue(passed(1));
    expect(await preview()).toEqual({
      ok: true,
      result: {
        seed: NAME,
        changes: false,
        version: 1,
        files: [{ file: YAML_FILE, text: EXPECTED }],
        readers: { models: [], cubes: [] },
        check: { ...passed(1), current: true },
        table: {
          file: CSV_FILE,
          after: {
            header: ["region", "target", "manager"],
            firstRows: [
              ["north", "100", "Ana"],
              ["south, east", "250", "Bo"],
            ],
            rows: 2,
            columns: 3,
          },
        },
      },
    });
  });

  it("counts the rows a change adds, removes, and changes by the key, and names changed columns", async () => {
    await published();
    const csv = "region,target,manager\nnorth,120,Ana\nwest,80,Cy\n";
    const columns = COLUMNS.map((column) =>
      column.name === "target"
        ? { ...column, type: "bigint" }
        : column.name === "manager"
          ? { ...column, pii: false }
          : column,
    );
    await draft({ ...DRAFT, csv, columns });
    const outcome = await preview();
    expect(outcome).toMatchObject({
      ok: true,
      result: {
        changes: true,
        table: { before: { rows: 2 }, after: { rows: 2 } },
        change: {
          rows: { added: 1, removed: 1, changed: 1, byKey: true },
          columns: {
            added: [],
            removed: [],
            retyped: [{ name: "target", before: "decimal(12,2)", after: "bigint" }],
            pii: [{ name: "manager", before: true, after: false }],
          },
        },
      },
    });
  });

  it("compares whole rows without a key, and names added and removed columns", async () => {
    await published();
    const csv = "region,target\nnorth,100\nnorth,100\nwest,80\n";
    await draft({ ...DRAFT, csv, columns: COLUMNS.slice(0, 2), key: undefined });
    expect(await preview()).toMatchObject({
      ok: true,
      result: {
        change: {
          rows: { added: 2, removed: 1, changed: 0, byKey: false },
          columns: { added: [], removed: ["manager"], retyped: [], pii: [] },
        },
      },
    });
  });
});

describe("draft.publish of a dbt seed", () => {
  it("refuses without a passed check of this version, and commits nothing", async () => {
    await draft();
    checks.latest.mockResolvedValue(undefined);
    const head = await git(repoDir, ["rev-parse", "HEAD"]);
    const refused = await runCommand(
      "draft.publish",
      { kind: "dbt.seed", name: NAME, version: 1 },
      as(OMAR),
    );
    expect(refused).toMatchObject({ ok: false, error: { code: "conflict" } });
    expect(messageOf(refused)).toContain("draft.check");
    expect(await git(repoDir, ["rev-parse", "HEAD"])).toBe(head);
  });

  it("commits both files as the person, clears the draft, and starts dbt_build", async () => {
    expect(await publishDraft()).toEqual({
      ok: true,
      result: { seed: NAME, files: [CSV_FILE, YAML_FILE], build: { id: "b-1", status: "queued" } },
    });
    expect(await git(repoDir, ["log", "-1", "--format=%ae %s"])).toBe(
      `${OMAR} Publish dbt seed ${NAME}\n`,
    );
    expect(await git(repoDir, ["show", "--name-only", "--format=", "HEAD"])).toBe(
      `${CSV_FILE}\n${YAML_FILE}\n`,
    );
    expect(await readFile(join(repoDir, CSV_FILE), "utf8")).toBe(WRITTEN);
    expect(await readFile(join(repoDir, YAML_FILE), "utf8")).toBe(EXPECTED);
    expect((await seeds.get(NAME)).draft).toBeUndefined();
    expect(drop).toHaveBeenCalledWith(DROPS.dbtScratch, NAME, expect.anything(), undefined);
    expect(loads.start).toHaveBeenCalledWith(
      {
        load: "dbt_build",
        settings: {},
        tags: {
          "dipper/started-by": OMAR,
          "dipper/surface": "cli",
          "dipper/published-dbt-seed": NAME,
        },
      },
      undefined,
    );
  });
});

describe("dbt.seed.remove", () => {
  beforeEach(async () => {
    await published();
  });

  it("refuses while a model reads it, naming the model", async () => {
    await writeFile(
      join(repoDir, "transform", "models", "fct_targets.sql"),
      `select region from {{ ref('${NAME}') }}\n`,
    );
    await commit("Read the seed");
    const refused = await runCommand("dbt.seed.remove", { seed: NAME }, as(OMAR));
    expect(refused).toMatchObject({ ok: false, error: { code: "conflict" } });
    expect(messageOf(refused)).toContain("fct_targets");
    expect(drop).not.toHaveBeenCalled();
  });

  it("refuses while a snapshot's YAML watches it, naming the snapshot", async () => {
    await mkdir(join(repoDir, "transform", "snapshots"), { recursive: true });
    await writeFile(
      join(repoDir, "transform", "snapshots", "target_history.yml"),
      `snapshots:\n  - name: target_history\n    relation: ref('${NAME}')\n    config: { unique_key: region, strategy: check, check_cols: all }\n`,
    );
    await commit("Watch the seed");
    const refused = await runCommand("dbt.seed.remove", { seed: NAME }, as(OMAR));
    expect(refused).toMatchObject({ ok: false, error: { code: "conflict" } });
    expect(messageOf(refused)).toContain("the snapshots target_history");
    expect(drop).not.toHaveBeenCalled();
  });

  it("refuses while a snapshot's YAML in the seed folders watches it", async () => {
    await writeFile(
      join(repoDir, "transform", "seeds", "history.yml"),
      `snapshots:\n  - name: target_history\n    relation: ref('${NAME}')\n    config: { unique_key: region, strategy: check, check_cols: all }\n`,
    );
    await commit("Watch the seed");
    const refused = await runCommand("dbt.seed.remove", { seed: NAME }, as(OMAR));
    expect(messageOf(refused)).toContain("the snapshots target_history");
    expect(drop).not.toHaveBeenCalled();
  });

  it("removes its CSV and YAML as the person, then has Pipelines delete its table", async () => {
    expect(await runCommand("dbt.seed.remove", { seed: NAME }, as(OMAR))).toEqual({
      ok: true,
      result: { seed: NAME, files: [CSV_FILE, YAML_FILE], drop: { id: "d-1", status: "queued" } },
    });
    expect(await git(repoDir, ["log", "-1", "--format=%ae %s"])).toBe(
      `${OMAR} Remove dbt seed ${NAME}\n`,
    );
    expect(await rejectionOf(readFile(join(repoDir, CSV_FILE), "utf8"))).toBeInstanceOf(Error);
    expect(await rejectionOf(readFile(join(repoDir, YAML_FILE), "utf8"))).toBeInstanceOf(Error);
    expect(drop).toHaveBeenCalledWith(DROPS.modelTable, NAME, expect.anything(), undefined);
  });

  it("refuses a seed the project doesn't have", async () => {
    const refused = await runCommand("dbt.seed.remove", { seed: "nope" }, as(OMAR));
    expect(refused).toMatchObject({ ok: false, error: { code: "not_found" } });
  });
});
