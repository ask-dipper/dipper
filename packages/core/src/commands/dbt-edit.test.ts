// Tests for dbt.get and dbt.edit (concept/data-stack.md#changing-dbt-models): file-based dbt
// model drafts under the unified 'dbt' draft kind.
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Type from "typebox";
import { Value } from "typebox/value";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Context, Envelope } from "../command.ts";
import { chainFiles } from "../dbt/below.ts";
import type { DbtCheck, DbtChecks } from "../dbt/checks.ts";
import type { DbtDraftBody } from "../dbt/draft.ts";
import { DBT_DRAFTS } from "../dbt/stored.ts";
import { fileStore } from "../drafts/file.ts";
import { memoryDrafts } from "../drafts/store.ts";
import { readDraft } from "../drafts/versioned.ts";
import type { Drops } from "../loads/drop-runner.ts";
import type { LoadRunner, LoadRun } from "../loads/runner.ts";
import { runCommand } from "../registry.ts";
import { git } from "../repo/git.ts";
import { repoWithMarts } from "../test/cube-repo.ts";
import { contextIn, supportContext } from "./client-repo.ts";
import { openDraftStores } from "./draft.ts";

const CUBE = { apiUrl: "http://127.0.0.1:1", secret: "test" };
const OMAR = "omar@acme.com";
const WHO = ["-c", "user.name=Test", "-c", "user.email=test@acme.com"];
const RUN: LoadRun = {
  id: "run-1",
  status: "succeeded",
  startedAt: "2026-11-18T14:52:00.000Z",
  endedAt: "2026-11-18T14:56:00.000Z",
};

const REFUNDS_SQL = `-- Refund lines from orders
select
    refund_id,
    order_id,
    refunded_at,
    amount,
    reason,
    customer_email
from {{ ref('fct_orders') }}
where amount > 0
`;

const ORDERS_SQL = `-- One row per order
select
    order_id,
    cost,
    order_value,
    ordered_at,
    customer_email
from {{ source('shopify', 'orders') }}
`;

interface FakeChecks {
  readonly start: ReturnType<typeof vi.fn<DbtChecks["start"]>>;
  readonly latest: ReturnType<typeof vi.fn<DbtChecks["latest"]>>;
  readonly rules: {
    readonly start: ReturnType<typeof vi.fn<DbtChecks["start"]>>;
    readonly latest: ReturnType<typeof vi.fn<DbtChecks["latest"]>>;
  };
}

let repoDir: string;
let drafts: ReturnType<typeof memoryDrafts<DbtDraftBody>>;
let checks: FakeChecks;

async function commitFile(file: string, text: string, message: string): Promise<void> {
  await writeFile(join(repoDir, file), text);
  await git(repoDir, ["add", file]);
  await git(repoDir, [...WHO, "commit", "--quiet", `--message=${message}`]);
}

beforeEach(async () => {
  repoDir = await repoWithMarts();
  drafts = memoryDrafts<DbtDraftBody>();
  checks = {
    start: vi.fn<DbtChecks["start"]>().mockResolvedValue(RUN),
    latest: vi.fn<DbtChecks["latest"]>().mockResolvedValue(undefined),
    rules: {
      start: vi.fn<DbtChecks["start"]>().mockResolvedValue(RUN),
      latest: vi.fn<DbtChecks["latest"]>().mockResolvedValue(undefined),
    },
  };
  await writeFile(join(repoDir, "transform", "models", "fct_refunds.sql"), REFUNDS_SQL);
  await writeFile(join(repoDir, "transform", "models", "fct_orders.sql"), ORDERS_SQL);
  await git(repoDir, ["add", "."]);
  await git(repoDir, [...WHO, "commit", "--quiet", "--message=Add model SQL files"]);
});

const as = (email: string, more: Partial<Context> = {}): Context => ({
  ...contextIn(repoDir, email, CUBE),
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
  ...more,
});

async function checked(model: string, version = 1): Promise<string> {
  expect(
    await runCommand("draft.check", { kind: "dbt", name: model, version }, as(OMAR)),
  ).toMatchObject({ ok: true, result: { version } });
  const commit = (await git(repoDir, ["rev-parse", `dipper/dbt-check/${model}`])).trim();
  const passed: DbtCheck = { run: RUN, version, failed: 0, problems: [], nodes: [], commit };
  checks.latest.mockResolvedValue(passed);
  return commit;
}

const errorOf = (envelope: Envelope): { code: string; message: string } => {
  expect(envelope.ok).toBe(false);
  return envelope.ok ? { code: "", message: "" } : envelope.error;
};

const GetResult = Type.Object({
  ok: Type.Literal(true),
  result: Type.Object({
    draft: Type.Optional(
      Type.Object({
        sql: Type.String(),
        yaml: Type.Optional(Type.String()),
        version: Type.Number(),
      }),
    ),
  }),
});

describe("dbt.get and dbt.edit", () => {
  it("refuses non-developer admins and MCP callers for dbt.get and dbt.edit", async () => {
    for (const email of ["nia@acme.com", "maya@acme.com", "li@acme.com"]) {
      await expect(
        runCommand("dbt.get", { model: "fct_refunds" }, as(email)),
      ).resolves.toMatchObject({ ok: false, error: { code: "forbidden" } });
      await expect(
        runCommand(
          "dbt.edit",
          { model: "fct_refunds", sql: [{ old: "amount > 0", new: "amount >= 0" }] },
          as(email),
        ),
      ).resolves.toMatchObject({ ok: false, error: { code: "forbidden" } });
    }
    const mcp = as(OMAR, { surface: { name: "mcp", scope: "write" } });
    await expect(runCommand("dbt.get", { model: "fct_refunds" }, mcp)).resolves.toMatchObject({
      ok: false,
      error: { code: "unknown_command" },
    });
    await expect(
      runCommand(
        "dbt.edit",
        { model: "fct_refunds", sql: [{ old: "amount > 0", new: "amount >= 0" }] },
        mcp,
      ),
    ).resolves.toMatchObject({ ok: false, error: { code: "unknown_command" } });

    const support = { ...supportContext(repoDir, CUBE), draftStores: { dbt: drafts } };
    await expect(runCommand("dbt.get", { model: "fct_refunds" }, support)).resolves.toMatchObject({
      ok: true,
    });
  });

  it("reads published files and open draft text via dbt.get", async () => {
    const before = await runCommand("dbt.get", { model: "fct_refunds" }, as(OMAR));
    expect(before).toMatchObject({
      ok: true,
      result: {
        model: "fct_refunds",
        published: {
          sqlFile: "transform/models/fct_refunds.sql",
          sql: REFUNDS_SQL,
          yamlFile: "transform/models/marts.yml",
        },
      },
    });
    await runCommand(
      "dbt.edit",
      { model: "fct_refunds", sql: [{ old: "amount > 0", new: "amount >= 1" }] },
      as(OMAR),
    );
    const after = await runCommand("dbt.get", { model: "fct_refunds" }, as(OMAR));
    expect(after).toMatchObject({
      ok: true,
      result: {
        model: "fct_refunds",
        published: { sqlFile: "transform/models/fct_refunds.sql", sql: REFUNDS_SQL },
        draft: {
          sqlFile: "transform/models/fct_refunds.sql",
          sql: REFUNDS_SQL.replace("amount > 0", "amount >= 1"),
          yamlFile: "transform/models/marts.yml",
          version: 1,
          by: OMAR,
        },
      },
    });
  });

  it("edits SQL only, YAML only, and both SQL and YAML while preserving comments and extra YAML keys", async () => {
    const withExtra = (await readFile(join(repoDir, "transform/models/marts.yml"), "utf8")).replace(
      "    description: One row per refund.\n",
      "    # Hand-written comment\n    description: One row per refund.\n    config:\n      tags: [finance]\n",
    );
    await commitFile("transform/models/marts.yml", withExtra, "Add comment and tag");

    const v1 = await runCommand(
      "dbt.edit",
      { model: "fct_refunds", sql: [{ old: "amount > 0", new: "amount >= 5" }] },
      as(OMAR),
    );
    expect(v1).toMatchObject({ ok: true, result: { version: 1, changes: true } });

    const v2 = await runCommand(
      "dbt.edit",
      {
        model: "fct_refunds",
        version: 1,
        yaml: [{ old: "One row per refund.", new: "One row per customer refund." }],
      },
      as(OMAR),
    );
    expect(v2).toMatchObject({ ok: true, result: { version: 2 } });

    const v3 = await runCommand(
      "dbt.edit",
      {
        model: "fct_refunds",
        version: 2,
        sql: [{ old: "amount >= 5", new: "amount >= 10" }],
        yaml: [{ old: "When the refund was processed.", new: "Timestamp of the refund." }],
      },
      as(OMAR),
    );
    expect(v3).toMatchObject({ ok: true, result: { version: 3 } });

    const got = await runCommand("dbt.get", { model: "fct_refunds" }, as(OMAR));
    expect(Value.Check(GetResult, got) ? got.result.draft?.sql : "").toContain(
      "-- Refund lines from orders",
    );
    expect(Value.Check(GetResult, got) ? got.result.draft?.sql : "").toContain("amount >= 10");
    const yaml = Value.Check(GetResult, got) ? (got.result.draft?.yaml ?? "") : "";
    expect(yaml).toContain("# Hand-written comment");
    expect(yaml).toContain("tags: [finance]");
    expect(yaml).toContain("Timestamp of the refund.");
  });

  it("reopens the store and returns a dbt.edit draft from draft.get and draft.list", async () => {
    const dir = await mkdtemp(join(tmpdir(), "dipper-dbt-edit-store-"));
    const diskContext = (): Context => ({
      ...contextIn(repoDir, OMAR, CUBE),
      draftStores: openDraftStores((folder, isBody) => fileStore(join(dir, folder), isBody)),
      dbtChecks: checks,
    });
    await expect(
      runCommand(
        "dbt.edit",
        { model: "fct_refunds", sql: [{ old: "amount > 0", new: "amount >= 2" }] },
        diskContext(),
      ),
    ).resolves.toMatchObject({ ok: true, result: { version: 1 } });

    // Reopen from disk using a fresh store instance.
    await expect(
      runCommand("draft.get", { kind: "dbt", name: "fct_refunds" }, diskContext()),
    ).resolves.toMatchObject({
      ok: true,
      result: {
        name: "fct_refunds",
        version: 1,
        definition: { edit: true, model: "fct_refunds" },
      },
    });
    await expect(runCommand("draft.list", { kind: "dbt" }, diskContext())).resolves.toMatchObject({
      ok: true,
      result: [expect.objectContaining({ name: "fct_refunds", version: 1 })],
    });
  });

  it("requires at least one of sql or yaml and enforces version conflicts", async () => {
    await expect(runCommand("dbt.edit", { model: "fct_refunds" }, as(OMAR))).resolves.toMatchObject(
      { ok: false, error: { code: "invalid_input" } },
    );
    await expect(
      runCommand(
        "dbt.edit",
        { model: "fct_refunds", version: 1, sql: [{ old: "amount > 0", new: "amount >= 1" }] },
        as(OMAR),
      ),
    ).resolves.toMatchObject({ ok: false, error: { code: "conflict" } });

    await runCommand(
      "dbt.edit",
      { model: "fct_refunds", sql: [{ old: "amount > 0", new: "amount >= 1" }] },
      as(OMAR),
    );
    await expect(
      runCommand(
        "dbt.edit",
        { model: "fct_refunds", sql: [{ old: "amount >= 1", new: "amount >= 2" }] },
        as(OMAR),
      ),
    ).resolves.toMatchObject({ ok: false, error: { code: "conflict" } });
    await expect(
      runCommand(
        "dbt.edit",
        { model: "fct_refunds", version: 9, sql: [{ old: "amount >= 1", new: "amount >= 2" }] },
        as(OMAR),
      ),
    ).resolves.toMatchObject({ ok: false, error: { code: "conflict" } });
  });

  it("refuses non-unique or missing replacements with file, field, and index without modifying the draft", async () => {
    await runCommand(
      "dbt.edit",
      { model: "fct_refunds", sql: [{ old: "amount > 0", new: "amount >= 1" }] },
      as(OMAR),
    );
    const missing = await runCommand(
      "dbt.edit",
      {
        model: "fct_refunds",
        version: 1,
        sql: [
          { old: "amount >= 1", new: "amount >= 2" },
          { old: "does_not_exist", new: "x" },
        ],
      },
      as(OMAR),
    );
    expect(errorOf(missing).code).toBe("invalid_input");
    expect(errorOf(missing).message).toMatch(/Replacement 2.*sql.*fct_refunds\.sql.*nowhere/);
    const nonUnique = await runCommand(
      "dbt.edit",
      {
        model: "fct_refunds",
        version: 1,
        yaml: [{ old: "name:", new: "renamed:" }],
      },
      as(OMAR),
    );
    expect(errorOf(nonUnique).code).toBe("invalid_input");
    expect(errorOf(nonUnique).message).toMatch(/Replacement 1.*yaml.*marts\.yml.*times/);
    // Draft stayed at version 1 with its original edited SQL.
    const got = await runCommand("dbt.get", { model: "fct_refunds" }, as(OMAR));
    const draft = Value.Check(GetResult, got) ? got.result.draft : undefined;
    expect(draft?.version).toBe(1);
    expect(draft?.sql).toContain("amount >= 1");
  });

  it("refuses dbt.edit when the model has no sql file and no open draft", async () => {
    const res = await runCommand(
      "dbt.edit",
      { model: "fct_missing", sql: [{ old: "a", new: "b" }] },
      as(OMAR),
    );
    expect(errorOf(res).code).toBe("not_found");
    expect(errorOf(res).message).toContain("dbt.draft");
  });

  it("refuses yaml edits on a bare model with no yaml file and falls back description to model name", async () => {
    await commitFile(
      "transform/models/fct_bare.sql",
      "select 1 as id\n",
      "Add bare model without YAML",
    );
    const bareYaml = await runCommand(
      "dbt.edit",
      { model: "fct_bare", yaml: [{ old: "a", new: "b" }] },
      as(OMAR),
    );
    expect(errorOf(bareYaml).code).toBe("invalid_input");
    expect(errorOf(bareYaml).message).toContain("dbt.draft");

    await expect(
      runCommand(
        "dbt.edit",
        { model: "fct_bare", sql: [{ old: "select 1 as id", new: "select 2 as id" }] },
        as(OMAR),
      ),
    ).resolves.toMatchObject({ ok: true, result: { version: 1 } });

    const kept = await readDraft(DBT_DRAFTS, as(OMAR), "fct_bare");
    expect(kept.definition.description).toBe("fct_bare");
  });

  it("refuses unsafe SQL/Jinja including published models with unsupported Jinja", async () => {
    await expect(
      runCommand(
        "dbt.edit",
        {
          model: "fct_refunds",
          sql: [{ old: "amount > 0", new: "amount > {{ env_var('MIN_AMT') }}" }],
        },
        as(OMAR),
      ),
    ).resolves.toMatchObject({ ok: false, error: { code: "invalid_input" } });

    await commitFile(
      "transform/models/fct_jinja.sql",
      "{% set cutoff = 5 %}\nselect 1 as id where 10 > {{ cutoff }}\n",
      "Add model with unsupported Jinja",
    );
    const jinjaRes = await runCommand(
      "dbt.edit",
      { model: "fct_jinja", sql: [{ old: "10 >", new: "20 >" }] },
      as(OMAR),
    );
    expect(errorOf(jinjaRes).code).toBe("invalid_input");
    expect(errorOf(jinjaRes).message).toContain("unsupported Jinja");
  });

  it("refuses source('staging', ...) when Pipelines builds the project", async () => {
    await commitFile("client.yaml", "sources: {}\n", "Add client.yaml");
    const stagingRes = await runCommand(
      "dbt.edit",
      {
        model: "fct_refunds",
        sql: [
          {
            old: "{{ ref('fct_orders') }}",
            new: "{{ source('staging', 'stg_shopify__orders') }}",
          },
        ],
      },
      as(OMAR),
    );
    expect(errorOf(stagingRes).code).toBe("invalid_input");
    expect(errorOf(stagingRes).message).toContain("{{ ref('stg_shopify__orders') }}");
  });

  it("refuses invalid YAML, removing the target model, or editing sibling models in a shared YAML file", async () => {
    await expect(
      runCommand(
        "dbt.edit",
        {
          model: "fct_refunds",
          yaml: [
            { old: "    description: One row per refund.", new: "    description: [unclosed" },
          ],
        },
        as(OMAR),
      ),
    ).resolves.toMatchObject({ ok: false, error: { code: "invalid_input" } });

    const renamed = await runCommand(
      "dbt.edit",
      {
        model: "fct_refunds",
        yaml: [{ old: "  - name: fct_refunds", new: "  - name: fct_refunds_renamed" }],
      },
      as(OMAR),
    );
    expect(errorOf(renamed).code).toBe("invalid_input");
    expect(errorOf(renamed).message).toContain("remove or rename");

    const sibling = await runCommand(
      "dbt.edit",
      {
        model: "fct_refunds",
        yaml: [
          { old: "      - { name: cost }", new: "      - { name: cost, description: Changed }" },
        ],
      },
      as(OMAR),
    );
    expect(errorOf(sibling).code).toBe("invalid_input");
    expect(errorOf(sibling).message).toContain("fct_orders");
  });

  it("detects unflagged PII columns on dbt.edit preview", async () => {
    await runCommand(
      "dbt.edit",
      {
        model: "fct_refunds",
        yaml: [
          {
            old: "      - { name: customer_email, config: { meta: { pii: true } } }",
            new: "      - { name: customer_email, config: { meta: { pii: false } } }",
          },
        ],
      },
      as(OMAR),
    );
    const preview = await runCommand(
      "draft.preview",
      { kind: "dbt", name: "fct_refunds" },
      as(OMAR),
    );
    expect(preview).toMatchObject({
      ok: true,
      result: { unflagged: ["customer_email"] },
    });
    expect(JSON.stringify(preview)).toContain('"name":"refund_id"');
  });

  it("refuses dbt.draft when an open file-based dbt.edit draft exists", async () => {
    await runCommand(
      "dbt.edit",
      { model: "fct_refunds", sql: [{ old: "amount > 0", new: "amount >= 1" }] },
      as(OMAR),
    );
    const drafted = await runCommand(
      "dbt.draft",
      {
        model: "fct_refunds",
        version: 1,
        description: "Replaced",
        sql: "select 1 as refund_id",
        columns: [{ name: "refund_id", description: "id", type: "bigint", pii: false }],
      },
      as(OMAR),
    );
    expect(errorOf(drafted).code).toBe("conflict");
    expect(errorOf(drafted).message).toContain("dbt.edit");
  });

  it("edits an open structured dbt.draft using dbt.get text even when sharing a YAML file with a draft below", async () => {
    // Draft fct_orders (lower) and fct_refunds (upper, reads fct_orders), both sharing marts.yml.
    await runCommand(
      "dbt.draft",
      {
        model: "fct_orders",
        description: "Orders draft.",
        sql: "select 1 as order_id",
        columns: [{ name: "order_id", description: "Order id.", type: "bigint", pii: false }],
      },
      as(OMAR),
    );
    await runCommand(
      "dbt.draft",
      {
        model: "fct_refunds",
        description: "Refunds structured draft.",
        sql: "select order_id from {{ ref('fct_orders') }}",
        columns: [{ name: "order_id", description: "Order id.", type: "bigint", pii: false }],
      },
      as(OMAR),
    );

    const got = await runCommand("dbt.get", { model: "fct_refunds" }, as(OMAR));
    expect(Value.Check(GetResult, got)).toBe(true);
    const yaml = Value.Check(GetResult, got) ? (got.result.draft?.yaml ?? "") : "";
    expect(yaml).toContain("description: Refunds structured draft.");
    // Standalone rendering does NOT include the lower draft's description for fct_orders.
    expect(yaml).not.toContain("description: Orders draft.");

    const edited = await runCommand(
      "dbt.edit",
      {
        model: "fct_refunds",
        version: 1,
        yaml: [
          {
            old: "description: Refunds structured draft.",
            new: "description: Refunds edited draft.",
          },
        ],
      },
      as(OMAR),
    );
    expect(edited).toMatchObject({
      ok: true,
      result: { version: 2, with: [{ model: "fct_orders", version: 1 }] },
    });
  });

  it("chains a dbt.edit draft above a structured dbt.draft and passes chainFiles output to runRules", async () => {
    await commitFile("client.yaml", "sources: {}\n", "Enable Pipelines rules");
    const passedRules: DbtCheck = {
      run: RUN,
      version: 1,
      failed: 0,
      problems: [],
      nodes: [],
    };
    checks.rules.latest.mockResolvedValue(passedRules);

    await runCommand(
      "dbt.draft",
      {
        model: "fct_orders",
        description: "Orders structured draft.",
        sql: "select 1 as order_id",
        columns: [{ name: "order_id", description: "Order id.", type: "bigint", pii: false }],
      },
      as(OMAR),
    );

    const edited = await runCommand(
      "dbt.edit",
      {
        model: "fct_refunds",
        sql: [{ old: "amount > 0", new: "amount >= 99" }],
        yaml: [{ old: "One row per refund.", new: "One row per refund (edited)." }],
      },
      as(OMAR),
    );
    expect(edited).toMatchObject({
      ok: true,
      result: { version: 1, with: [{ model: "fct_orders", version: 1 }] },
    });

    const kept = await readDraft(DBT_DRAFTS, as(OMAR), "fct_refunds");
    const chained = await chainFiles(as(OMAR), kept.definition);
    const rulesCommit = checks.rules.start.mock.calls.at(-1)?.[0].ref ?? "";
    expect(rulesCommit).not.toBe("");
    for (const { file, text } of chained.files) {
      expect(await git(repoDir, ["show", `${rulesCommit}:${file}`])).toBe(text);
    }
    const mergedYaml = chained.files.find(
      ({ file }) => file === "transform/models/marts.yml",
    )?.text;
    expect(mergedYaml).toContain("Orders structured draft.");
    expect(mergedYaml).toContain("One row per refund (edited).");
  });

  it("refuses stale base files on save, check, preview, and publish including unset base when file now exists", async () => {
    // 1. Existing published model changed on main -> save, check, preview all refuse.
    await runCommand(
      "dbt.edit",
      { model: "fct_refunds", sql: [{ old: "amount > 0", new: "amount >= 1" }] },
      as(OMAR),
    );
    await commitFile(
      "transform/models/fct_refunds.sql",
      REFUNDS_SQL.replace("amount > 0", "amount > 100"),
      "Concurrent edit on main",
    );
    const staleSave = await runCommand(
      "dbt.edit",
      { model: "fct_refunds", version: 1, sql: [{ old: "amount >= 1", new: "amount >= 2" }] },
      as(OMAR),
    );
    expect(errorOf(staleSave).code).toBe("conflict");
    expect(errorOf(staleSave).message).toContain("fct_refunds.sql");
    expect(errorOf(staleSave).message).toContain("draft.discard");
    await expect(
      runCommand("draft.check", { kind: "dbt", name: "fct_refunds", version: 1 }, as(OMAR)),
    ).resolves.toMatchObject({ ok: false, error: { code: "conflict" } });
    await expect(
      runCommand("draft.preview", { kind: "dbt", name: "fct_refunds" }, as(OMAR)),
    ).resolves.toMatchObject({ ok: false, error: { code: "conflict" } });

    // 2. Unset base (brand new model converted to dbt.edit) where file is then added on main.
    await runCommand(
      "dbt.draft",
      {
        model: "fct_new_one",
        description: "Brand new model.",
        sql: "select 1 as id",
        columns: [{ name: "id", description: "Id.", type: "bigint", pii: false }],
      },
      as(OMAR),
    );
    await runCommand(
      "dbt.edit",
      { model: "fct_new_one", version: 1, sql: [{ old: "select 1", new: "select 2" }] },
      as(OMAR),
    );
    await mkdir(join(repoDir, "transform/models/marts"), { recursive: true });
    await commitFile(
      "transform/models/marts/fct_new_one.sql",
      "select 99 as id\n",
      "File added on main",
    );
    const addedOnMain = await runCommand(
      "draft.preview",
      { kind: "dbt", name: "fct_new_one" },
      as(OMAR),
    );
    expect(errorOf(addedOnMain).code).toBe("conflict");
    expect(errorOf(addedOnMain).message).toContain("was added on main");
  });

  it("refuses publish when a file changes on main after a passed check and leaves main unchanged", async () => {
    await runCommand(
      "dbt.edit",
      { model: "fct_refunds", sql: [{ old: "amount > 0", new: "amount >= 1" }] },
      as(OMAR),
    );
    await checked("fct_refunds", 1);

    const concurrentSql = REFUNDS_SQL.replace("amount > 0", "amount > 500");
    await commitFile("transform/models/fct_refunds.sql", concurrentSql, "Main changed after check");
    const headBefore = await git(repoDir, ["rev-parse", "HEAD"]);

    const published = await runCommand(
      "draft.publish",
      { kind: "dbt", name: "fct_refunds", version: 1 },
      as(OMAR),
    );
    expect(errorOf(published).code).toBe("conflict");
    expect(errorOf(published).message).toContain("fct_refunds.sql");
    expect(await git(repoDir, ["rev-parse", "HEAD"])).toBe(headBefore);
    expect(await readFile(join(repoDir, "transform/models/fct_refunds.sql"), "utf8")).toBe(
      concurrentSql,
    );
  });

  it("blocks an upper draft when an edit draft below is stale, naming the lower draft", async () => {
    await runCommand(
      "dbt.edit",
      { model: "fct_orders", sql: [{ old: "order_value,", new: "order_value as gross_value," }] },
      as(OMAR),
    );
    await runCommand(
      "dbt.draft",
      {
        model: "fct_downstream",
        description: "Reads fct_orders.",
        sql: "select order_id from {{ ref('fct_orders') }}",
        columns: [{ name: "order_id", description: "Order id.", type: "bigint", pii: false }],
      },
      as(OMAR),
    );
    await commitFile(
      "transform/models/fct_orders.sql",
      ORDERS_SQL.replace("order_value,", "order_value, -- updated"),
      "Change lower model on main",
    );
    const blocked = await runCommand(
      "draft.preview",
      { kind: "dbt", name: "fct_downstream" },
      as(OMAR),
    );
    expect(errorOf(blocked).code).toBe("conflict");
    expect(errorOf(blocked).message).toContain("fct_orders");
  });

  it("completes draft.check, draft.preview, and draft.publish for a dbt.edit draft", async () => {
    await runCommand(
      "dbt.edit",
      {
        model: "fct_refunds",
        sql: [{ old: "amount > 0", new: "amount >= 25" }],
        yaml: [{ old: "One row per refund.", new: "One row per qualifying refund." }],
      },
      as(OMAR),
    );

    await checked("fct_refunds", 1);

    const preview = await runCommand(
      "draft.preview",
      { kind: "dbt", name: "fct_refunds" },
      as(OMAR),
    );
    expect(preview).toMatchObject({
      ok: true,
      result: {
        model: "fct_refunds",
        changes: true,
        version: 1,
        unflagged: [],
      },
    });

    const published = await runCommand(
      "draft.publish",
      { kind: "dbt", name: "fct_refunds", version: 1 },
      as(OMAR),
    );
    expect(published).toMatchObject({ ok: true });
    expect(await readFile(join(repoDir, "transform/models/fct_refunds.sql"), "utf8")).toContain(
      "amount >= 25",
    );
    expect(await readFile(join(repoDir, "transform/models/marts.yml"), "utf8")).toContain(
      "One row per qualifying refund.",
    );
  });

  it("refuses executable hooks (pre-hook, post_hook, sql_header) in model YAML", async () => {
    const withPreHook = await runCommand(
      "dbt.edit",
      {
        model: "fct_refunds",
        yaml: [
          {
            old: "description: One row per refund.",
            new: 'description: One row per refund.\n    config:\n      pre-hook: "drop table x"',
          },
        ],
      },
      as(OMAR),
    );
    expect(errorOf(withPreHook).code).toBe("invalid_input");
    expect(errorOf(withPreHook).message).toContain("pre-hook");

    const withSqlHeader = await runCommand(
      "dbt.edit",
      {
        model: "fct_refunds",
        yaml: [
          {
            old: "description: One row per refund.",
            new: 'description: One row per refund.\n    sql_header: "set x = 1"',
          },
        ],
      },
      as(OMAR),
    );
    expect(errorOf(withSqlHeader).code).toBe("invalid_input");
    expect(errorOf(withSqlHeader).message).toContain("sql_header");
  });

  it.each([
    ["an alias", 'meta: &hooks\n      pre_hook: "drop table x"\n    config: *hooks', "pre_hook"],
    [
      "a merge key",
      'meta: &hooks\n      post_hook: "drop table x"\n    config:\n      <<: *hooks',
      "post_hook",
    ],
    ["a + prefix", 'config:\n      +pre-hook: "drop table x"', "+pre-hook"],
    [
      "a model version",
      'versions:\n      - v: 1\n        config:\n          sql_header: "set x = 1"',
      "sql_header",
    ],
  ])("refuses an executable hook that reaches the model through %s", async (_, lines, key) => {
    const edited = await runCommand(
      "dbt.edit",
      {
        model: "fct_refunds",
        yaml: [
          {
            old: "description: One row per refund.",
            new: `description: One row per refund.\n    ${lines}`,
          },
        ],
      },
      as(OMAR),
    );
    expect(errorOf(edited).code).toBe("invalid_input");
    expect(errorOf(edited).message).toContain(key);
  });

  it("refuses YAML edits outside the target model's entry, such as top-level sources", async () => {
    const withSources = `version: 2

sources:
  - name: raw
    tables:
      - name: events

models:
  - name: fct_orders
    description: One row per order.
    columns:
      - name: order_id
        description: Order key.
        data_type: bigint
        config: { meta: { pii: false } }
`;
    await commitFile("transform/models/marts.yml", withSources, "Add sources section");

    const editedSource = await runCommand(
      "dbt.edit",
      {
        model: "fct_orders",
        yaml: [{ old: "name: events", new: "name: raw_events" }],
      },
      as(OMAR),
    );
    expect(errorOf(editedSource).code).toBe("invalid_input");
    expect(errorOf(editedSource).message).toContain("outside fct_orders's entry");
  });

  it("warns in unflagged when a dbt.edit removes a personal-data column's YAML entry", async () => {
    const withPii = `version: 2

models:
  - name: fct_orders
    description: One row per order.
    columns:
      - name: order_id
        description: Order key.
        data_type: bigint
        config: { meta: { pii: false } }
      - name: customer_email
        description: Customer email.
        data_type: varchar
        config: { meta: { pii: true } }
`;
    await commitFile("transform/models/marts.yml", withPii, "Add pii column");

    await runCommand(
      "dbt.edit",
      {
        model: "fct_orders",
        yaml: [
          {
            old: "      - name: customer_email\n        description: Customer email.\n        data_type: varchar\n        config: { meta: { pii: true } }\n",
            new: "",
          },
        ],
      },
      as(OMAR),
    );

    const preview = await runCommand(
      "draft.preview",
      { kind: "dbt", name: "fct_orders" },
      as(OMAR),
    );
    expect(preview).toMatchObject({
      ok: true,
      result: {
        unflagged: ["customer_email"],
      },
    });
  });

  it("preserves custom indentation in a shared YAML file when chaining two dbt.edit drafts", async () => {
    const fourSpaceYaml = [
      "version: 2",
      "",
      "models:",
      "    - name: fct_orders",
      "      description: Four-space orders.",
      "      columns:",
      "          - name: order_id",
      "            description: Order key.",
      "            data_type: bigint",
      "            config: { meta: { pii: false } }",
      "    - name: fct_refunds",
      "      description: Four-space refunds.",
      "      columns:",
      "          - name: refund_id",
      "            description: Refund key.",
      "            data_type: bigint",
      "            config: { meta: { pii: false } }",
      "",
    ].join("\n");
    await commitFile("transform/models/marts.yml", fourSpaceYaml, "Use 4-space YAML indentation");
    await commitFile(
      "transform/models/fct_refunds.sql",
      "select order_id as refund_id from {{ ref('fct_orders') }}\n",
      "Make fct_refunds read fct_orders",
    );

    await runCommand(
      "dbt.edit",
      {
        model: "fct_orders",
        yaml: [{ old: "Four-space orders.", new: "Updated four-space orders." }],
      },
      as(OMAR),
    );
    const chained = await runCommand(
      "dbt.edit",
      {
        model: "fct_refunds",
        sql: [{ old: "refund_id from", new: "refund_id, 1 as one from" }],
      },
      as(OMAR),
    );
    const EditFilesResult = Type.Object({
      ok: Type.Literal(true),
      result: Type.Object({
        files: Type.Array(Type.Object({ file: Type.String(), text: Type.String() })),
      }),
    });
    const parsed = Value.Parse(EditFilesResult, chained);
    expect(
      parsed.result.files.find(({ file }) => file === "transform/models/marts.yml")?.text,
    ).toBe(fourSpaceYaml.replace("Four-space orders.", "Updated four-space orders."));
  });
});
