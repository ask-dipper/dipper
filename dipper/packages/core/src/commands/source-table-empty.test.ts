// A developer confirms that a source has really emptied one table: previewed, reviewed by the same
// person, and only for the table and the rows they saw.
import { describe, expect, it, vi } from "bun:test";
import type { Context } from "../command.ts";
import { startFakeDagster } from "../dagster/fake.ts";
import { dagsterPorts } from "../dagster/client.ts";
import type { Drops } from "../loads/drop-runner.ts";
import type { OneRun } from "../loads/run-reader.ts";
import { emptiedBy } from "../loads/table-empty.ts";
import { runCommand } from "../registry.ts";
import { runsWith } from "../test/active-runs.ts";
import { matching } from "../test/matching.ts";
import { testContext } from "../test/context.ts";

const DEVELOPER = "omar@acme.com";
const AT = { source: "bigquery", connection: "vendor", table: "items" };
const ASK = { ...AT, preview: "preview-1", rows: 3 };

const PREVIEW: OneRun = {
  id: "preview-1",
  job: "source_table_empty",
  status: "succeeded",
  startedBy: DEVELOPER,
  queuedAt: "2026-11-18T13:54:00.000Z",
  endedAt: "2026-11-18T13:55:00.000Z",
  reported: [
    {
      step: "confirm_empty_table",
      details: {
        source: "bigquery.vendor",
        table: "items",
        mode: "preview",
        "removed:items": "1",
        "removed:items__tags": "2",
      },
    },
  ],
};

function setUp(run: OneRun = PREVIEW, parts: Partial<Context> = {}) {
  const startEmpty = vi
    .fn<Drops["startEmpty"]>()
    .mockResolvedValue({ id: "new", status: "queued" });
  const runs = { ...runsWith([]), get: async () => Promise.resolve(run) };
  const context = testContext({
    person: { email: DEVELOPER, role: "developer", groups: [], admin: false, support: false },
    cube: { apiUrl: "http://127.0.0.1:1", secret: "unused" },
    repoDir: "/nowhere",
    runs,
    drops: { start: vi.fn<Drops["start"]>(), startEmpty },
    ...parts,
  });
  return { context, startEmpty };
}

describe("source.table.empty", () => {
  it("previews one table by name, and reads its counts", async () => {
    const { context, startEmpty } = setUp();
    expect(await runCommand("source.table.empty.preview", AT, context)).toMatchObject({
      ok: true,
      result: { ...AT, run: { id: "new" } },
    });
    expect(startEmpty.mock.calls[0]?.[0]).toEqual({
      source: "bigquery.vendor",
      table: "items",
      mode: "preview",
    });
    expect(
      await runCommand("source.table.empty.status", { run: "preview-1" }, context),
    ).toMatchObject({
      ok: true,
      result: { ...AT, mode: "preview", rows: { items: 1, items__tags: 2 }, total: 3 },
    });
  });

  it("applies the preview the same person reviewed", async () => {
    const { context, startEmpty } = setUp();
    expect(await runCommand("source.table.empty.apply", ASK, context)).toMatchObject({
      ok: true,
      result: { ...AT, run: { id: "new" } },
    });
    expect(startEmpty.mock.calls.map(([settings, tags]) => [settings, tags])).toEqual([
      [
        {
          source: "bigquery.vendor",
          table: "items",
          mode: "apply",
          preview_run_id: "preview-1",
        },
        { "dipper/started-by": DEVELOPER, "dipper/surface": "cli" },
      ],
    ]);
  });

  const other = (details: Record<string, string>): OneRun => ({
    ...PREVIEW,
    reported: [
      {
        step: "confirm_empty_table",
        details: { ...PREVIEW.reported?.[0]?.details, ...details },
      },
    ],
  });
  it.each<[string, object, OneRun, string]>([
    ["another table", { table: "orders" }, PREVIEW, "conflict"],
    ["another connection", { connection: "eu" }, PREVIEW, "conflict"],
    ["a row count the preview didn't give", { rows: 2 }, PREVIEW, "conflict"],
    ["someone else's preview", {}, { ...PREVIEW, startedBy: "sam@acme.com" }, "conflict"],
    ["an old preview", {}, { ...PREVIEW, endedAt: "2026-11-18T13:44:59.000Z" }, "conflict"],
    ["an apply as its preview", {}, other({ mode: "apply" }), "conflict"],
    ["a failed preview", {}, { ...PREVIEW, status: "failed" }, "conflict"],
    ["another job's run", {}, { ...PREVIEW, job: "source_history_trim" }, "not_found"],
  ])("refuses %s, and starts nothing", async (_, ask, run, code) => {
    const { context, startEmpty } = setUp(run);
    expect(await runCommand("source.table.empty.apply", { ...ASK, ...ask }, context)).toMatchObject(
      { ok: false, error: { code } },
    );
    expect(startEmpty).not.toHaveBeenCalled();
  });

  it("refuses an apply without a preview, and anyone who isn't a developer", async () => {
    const { context, startEmpty } = setUp();
    expect(await runCommand("source.table.empty.apply", { ...AT, rows: 3 }, context)).toMatchObject(
      { ok: false, error: { code: "invalid_input" } },
    );
    const viewer: Context = { ...context, person: { ...context.person, role: "viewer" } };
    for (const [name, input] of [
      ["source.table.empty.preview", AT],
      ["source.table.empty.apply", ASK],
      ["source.table.empty.status", { run: "preview-1" }],
    ] as const) {
      expect(await runCommand(name, input, viewer)).toMatchObject({
        ok: false,
        error: { code: "forbidden" },
      });
    }
    expect(startEmpty).not.toHaveBeenCalled();
  });

  it("says to upgrade Dipper Connectors where Dagster has no such job", async () => {
    const dagster = await startFakeDagster();
    dagster.replies.push({
      body: { data: { repositoriesOrError: { __typename: "RepositoryConnection", nodes: [] } } },
    });
    const { drops } = dagsterPorts(dagster.url);
    const { context } = setUp(PREVIEW, { drops });
    const answer = await runCommand("source.table.empty.preview", AT, context);
    dagster.close();
    expect(answer).toMatchObject({
      ok: false,
      error: {
        code: "not_set_up",
        message: matching(/upgrades Dipper Connectors/u),
      },
    });
  });
});

describe("the table a failed load refused to empty", () => {
  const failed = (details?: Record<string, string>): OneRun => ({
    ...PREVIEW,
    job: "bigquery_vendor_load",
    status: "failed",
    ...(details === undefined ? {} : { failure: { details } }),
  });

  it("comes from the failure's own details", () => {
    const details = { refusal_kind: "source_emptied", source: "bigquery.vendor", table: "items" };
    expect(emptiedBy(failed(details))).toEqual(AT);
    expect(emptiedBy(failed({ ...details, source: "shopify_discounts" }))).toEqual({
      source: "shopify_discounts",
      table: "items",
    });
  });

  it("is unset for any other failure, such as an older Dipper Connectors'", () => {
    expect(emptiedBy(failed())).toBeUndefined();
    expect(emptiedBy(failed({ refusal_kind: "time_zone_mismatch" }))).toBeUndefined();
  });
});
