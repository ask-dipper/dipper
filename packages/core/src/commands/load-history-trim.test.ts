import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, it, vi } from "bun:test";
import { Value } from "typebox/value";
import type { OneRun, Runs } from "../loads/run-reader.ts";
import { CommandError } from "../errors.ts";
import { reconcileTrimBuilds } from "../history-trim-builds.ts";
import { AFTER_TRIM, TRIM_CHECK_JOB, TRIM_JOB, type Drops } from "../loads/drop-runner.ts";
import type { LoadHistories } from "../loads/history.ts";
import { startedRuns } from "../loads/followed.ts";
import { warningsDigest } from "../loads/history-trim-report.ts";
import { TrimPreview, TrimStatus } from "../loads/history-trim.ts";
import { runCommand } from "../registry.ts";
import { headCommit } from "../repo/git.ts";
import { withWriteLock } from "../repo/lock.ts";
import { setTrimSources, setUp, TEST_ORDER_WARNINGS } from "../test/sources.ts";

const LOAD = "shopify_orders_dlt_load";
const PREVIEW = { load: LOAD, cutoff: "2026-01-01" };
const CONTRACTS = [
  { version: 4, sources: undefined, resource: "shopify-orders" },
  { version: 5, sources: ["shopify_orders"], resource: undefined },
];

async function setup(email?: string, sources?: readonly string[]) {
  const made = await setUp(email);
  if (sources !== undefined) {
    if (made.context.sources === undefined) {
      throw new Error("Expected a Pipelines contract.");
    }
    await setTrimSources(made.context.sources.contract, sources, {
      shopify_orders: TEST_ORDER_WARNINGS,
    });
  }
  await writeFile(
    join(made.repoDir, "client.yaml"),
    `${await made.clientYaml()}    history_start: "2025-01-01"\n`,
  );
  const startTrim = vi.fn<NonNullable<Drops["startTrim"]>>();
  const trimBuild = vi.fn<NonNullable<Drops["trimBuild"]>>();
  const latestTrim = vi.fn<NonNullable<Drops["latestTrim"]>>();
  const trimRevisions = vi.fn<NonNullable<Drops["trimRevisions"]>>();
  const get = vi.fn<Runs["get"]>();
  const read = vi.fn<LoadHistories["read"]>().mockResolvedValue({
    load: LOAD,
    days: {
      first: "2025-01-01",
      last: "2026-10-01",
      perRun: 7,
      loaded: 10,
      missingDays: 5,
      missing: [],
    },
    historyLoads: [],
  });
  const ctx = {
    ...made.context,
    histories: { read, get: vi.fn(), start: vi.fn(), cancel: vi.fn() },
    drops: { start: vi.fn(), startTrim, trimBuild, trimRevisions, latestTrim },
    runs: {
      get,
      active: vi.fn().mockResolvedValue({ runs: [] }),
      logs: vi.fn(),
      cancel: vi.fn(),
      history: vi.fn(),
    },
  };
  const revision = await headCommit(ctx.repoDir);
  if (revision === undefined) {
    throw new Error("fixture has no head");
  }
  trimRevisions.mockResolvedValue({
    revision,
    warningsDigest: warningsDigest(TEST_ORDER_WARNINGS),
  });
  const at = ctx.now().toISOString();
  const detail = {
    mode: "preview",
    source: "shopify_orders",
    cutoff: PREVIEW.cutoff,
    revision: "(masked)",
    reporting_time_zone: "America/Los_Angeles",
    "removed:orders": "1",
  };
  const preview: OneRun = {
    id: "preview",
    job: TRIM_JOB,
    status: "succeeded",
    startedBy: ctx.person.email,
    queuedAt: at,
    endedAt: at,
    reported: [{ step: "trim_history", details: detail }],
  };
  const checked: OneRun = {
    id: "check",
    job: TRIM_CHECK_JOB,
    status: "succeeded",
    startedBy: ctx.person.email,
    queuedAt: at,
    reported: [
      {
        step: "check_history_trim_project",
        details: { revision: "(masked)", source: "shopify_orders" },
      },
    ],
  };
  get.mockImplementation(async (id) => {
    await Promise.resolve();
    return id === "preview" ? preview : id === "check" ? checked : undefined;
  });
  return {
    ...made,
    ctx,
    startTrim,
    trimBuild,
    trimRevisions,
    latestTrim,
    get,
    read,
    preview,
    detail,
  };
}

it.each(CONTRACTS)(
  "starts a preview and project check with warnings and the v$version source-list shape",
  async ({ sources, resource }) => {
    const { ctx, startTrim, clientYaml, loads } = await setup(undefined, sources);
    const before = await clientYaml();
    startTrim.mockImplementation(async ({ job }) => {
      await Promise.resolve();
      return { id: job, status: "queued" };
    });
    const preview = await runCommand("load.history.trim.preview", PREVIEW, ctx);
    if (!preview.ok || !Value.Check(TrimPreview, preview.result)) {
      throw new Error("expected a trim preview");
    }
    expect(startedRuns(PREVIEW, preview.result)).toEqual([
      { kind: "run", id: TRIM_JOB },
      { kind: "run", id: TRIM_CHECK_JOB },
    ]);
    const warnings = preview.result.warnings.join(" ");
    expect(warnings).toContain("refunded in the retained period");
    expect(warnings).toContain("returning customers will count as new");
    expect(warnings).toContain("comparisons against removed years are no longer supported");
    expect(startTrim.mock.calls.map(([work]) => work.job)).toEqual([TRIM_CHECK_JOB, TRIM_JOB]);
    expect(startTrim.mock.calls[1]?.[0].settings).toEqual({
      source: "shopify_orders",
      cutoff: PREVIEW.cutoff,
      mode: "preview",
    });
    const tags = startTrim.mock.calls[1]?.[0].tags;
    expect(tags?.["dipper/trim-warnings"]).toBe(warningsDigest(TEST_ORDER_WARNINGS));
    expect(tags?.["analytics/exclusive-resource"]).toBe(resource);
    expect(Object.hasOwn(tags ?? {}, "analytics/exclusive-resource")).toBe(resource !== undefined);
    expect(await clientYaml()).toBe(before);
    expect(loads.start).not.toHaveBeenCalled();
  },
);

it.each([[], ["Earlier adjustments are removed."]].map((warnings) => ({ warnings })))(
  "shows exactly the extra warnings published for another source: $warnings",
  async ({ warnings }) => {
    const { ctx, clientYaml, read, startTrim, loads } = await setup();
    if (ctx.sources === undefined) {
      throw new Error("Expected a Pipelines contract.");
    }
    const source = "other_orders";
    const renamed = (text: string) => text.replaceAll("shopify_orders", source);
    const load = renamed(LOAD);
    await setTrimSources(ctx.sources.contract, [source], { [source]: warnings });
    const contract = await readFile(ctx.sources.contract, "utf8");
    await writeFile(ctx.sources.contract, renamed(contract));
    await writeFile(join(ctx.repoDir, "client.yaml"), renamed(await clientYaml()));
    loads.list
      .mockReset()
      .mockResolvedValue([
        { name: load, title: "Other orders", location: "ingestion", settings: [], schedules: [] },
      ]);
    read.mockResolvedValue({ ...(await read(LOAD)), load });
    startTrim.mockImplementation(async ({ job }) => {
      await Promise.resolve();
      return { id: job, status: "queued" };
    });
    expect(await runCommand("load.history.trim.preview", { ...PREVIEW, load }, ctx)).toMatchObject({
      ok: true,
      result: {
        warnings: [
          "Dipper removes the older rows from current tables and reports. Dipper cannot restore them.",
          ...warnings,
        ],
      },
    });
    expect(startTrim.mock.calls[1]?.[0].settings["source"]).toBe(source);
  },
);

it.each([
  { sources: { shopify_orders: "shopify-orders" }, warnings: undefined },
  { sources: ["shopify_orders"], warnings: undefined },
  { sources: ["shopify_orders"], warnings: { another_source: [] } },
])(
  "requires published warnings before a new trim, but can read old runs",
  async ({ sources, warnings }) => {
    const { ctx, clientYaml, startTrim } = await setup();
    if (!ctx.sources) {
      throw new Error("Expected a Pipelines contract.");
    }
    await setTrimSources(ctx.sources.contract, sources, warnings);
    const before = await clientYaml();
    const message =
      "Upgrade Pipelines before trimming. This release does not publish trim warnings for this source.";
    expect(await runCommand("load.history", { load: LOAD }, ctx)).toMatchObject({
      ok: true,
      result: { trimBlocked: message },
    });
    for (const [name, input] of TRIM_ASKS.slice(0, 2)) {
      expect(await runCommand(name, input, ctx)).toMatchObject({
        ok: false,
        error: { message },
      });
    }
    expect(await runCommand("load.history.trim.status", { run: "preview" }, ctx)).toMatchObject({
      ok: true,
      result: { rows: { orders: 1 } },
    });
    expect(startTrim).not.toHaveBeenCalled();
    expect(await clientYaml()).toBe(before);
  },
);

it.each(["startTrim", "trimBuild", "trimRevisions"] as const)(
  "keeps history readable but blocks both the offer and preview without %s",
  async (missing) => {
    const { ctx, startTrim } = await setup(undefined, ["shopify_orders"]);
    const { [missing]: omitted, ...drops } = ctx.drops;
    const partial = { ...ctx, drops };
    const message = "Connect to a Pipelines stack that supports history trimming.";
    const history = await runCommand("load.history", { load: LOAD }, partial);
    expect(history).toMatchObject({
      ok: true,
      result: { days: { first: "2025-01-01" }, canExtend: true, trimBlocked: message },
    });
    expect(history).not.toHaveProperty("result.canTrim");
    expect(await runCommand("load.history.trim.preview", PREVIEW, partial)).toMatchObject({
      ok: false,
      error: { code: "not_set_up", message },
    });
    expect(omitted).not.toHaveBeenCalled();
    expect(startTrim).not.toHaveBeenCalled();
  },
);

it("refuses a trim when Pipelines 5 does not list the source", async () => {
  const { ctx, startTrim } = await setup(undefined, ["shopify_sessions"]);
  const error = "This Pipelines release has no date-cutoff rule for this source.";
  expect(await runCommand("load.history", { load: LOAD }, ctx)).toMatchObject({
    ok: true,
    result: { trimBlocked: error },
  });
  expect(await runCommand("load.history.trim.preview", PREVIEW, ctx)).toMatchObject({
    ok: false,
    error: { code: "invalid_input", message: error },
  });
  expect(startTrim).not.toHaveBeenCalled();
});

it("refuses to launch preview jobs with a personal token", async () => {
  const { ctx, startTrim } = await setup();
  expect(
    await runCommand("load.history.trim.preview", PREVIEW, {
      ...ctx,
      surface: { name: "web", via: "token" },
    }),
  ).toMatchObject({ ok: false, error: { code: "forbidden" } });
  expect(startTrim).not.toHaveBeenCalled();
});

const TRIM_ASKS = [
  ["load.history.trim.preview", PREVIEW],
  ["load.history.trim.apply", { ...PREVIEW, preview: "preview", projectCheck: "check" }],
  ["load.history.trim.status", { run: "preview" }],
  ["load.history.trim.rebuild", { run: "preview", retry: true }],
] as const;

// Sam is a viewer, Li an editor, and Maya an editor who is also an admin: none is a Developer.
it.each(["sam@acme.com", "li@acme.com", "maya@acme.com"])(
  "refuses every trim step to %s, who is not a Developer",
  async (email) => {
    const { ctx, startTrim, loads, get, clientYaml } = await setup(email);
    const before = await clientYaml();
    for (const [name, input] of TRIM_ASKS) {
      expect(await runCommand(name, input, ctx)).toMatchObject({
        ok: false,
        error: { code: "forbidden" },
      });
    }
    expect(startTrim).not.toHaveBeenCalled();
    expect(loads.start).not.toHaveBeenCalled();
    expect(get).not.toHaveBeenCalled();
    expect(await clientYaml()).toBe(before);
  },
);

it("refuses a whole-source snapshot without starting maintenance jobs", async () => {
  const { ctx, read, startTrim, loads } = await setup();
  loads.list
    .mockReset()
    .mockResolvedValue([
      {
        name: "shopify_products_load",
        title: "Products",
        dataset: "raw_products",
        location: "ingestion",
        settings: [],
        schedules: [],
      },
    ]);
  read.mockResolvedValue({ load: "shopify_products_load", historyLoads: [] });
  const refused = await runCommand(
    "load.history.trim.preview",
    { ...PREVIEW, load: "shopify_products_load" },
    ctx,
  );
  if (refused.ok) {
    throw new Error("expected a whole-source snapshot to be refused");
  }
  expect(refused.error.code).toBe("invalid_input");
  expect(refused.error.message).toContain("has no day-by-day history to trim");
  expect(await runCommand("load.history", { load: "shopify_products_load" }, ctx)).toMatchObject({
    ok: true,
    result: { trimBlocked: refused.error.message },
  });
  expect(startTrim).not.toHaveBeenCalled();
});

it("refuses a busy history load before starting either review", async () => {
  const { ctx, read, startTrim } = await setup();
  const history = await read(LOAD);
  read.mockResolvedValue({
    ...history,
    historyLoads: [
      {
        id: "active",
        status: "running",
        from: "2026-01-01",
        to: "2026-01-02",
        days: 2,
        loaded: 0,
        failed: 0,
        canceled: 0,
        startedAt: ctx.now().toISOString(),
      },
    ],
  });
  expect(await runCommand("load.history.trim.preview", PREVIEW, ctx)).toMatchObject({
    ok: false,
    error: { code: "conflict" },
  });
  expect(startTrim).not.toHaveBeenCalled();
});

it("refuses a report calendar mismatch without changing settings", async () => {
  const { ctx, get, preview, loads, startTrim } = await setup();
  get.mockResolvedValueOnce({
    ...preview,
    status: "failed",
    reason: "The calendars differ.",
    failure: { details: { refusal_kind: "time_zone_mismatch" } },
  });
  expect(
    await runCommand(
      "load.history.trim.apply",
      { ...PREVIEW, preview: "preview", projectCheck: "check" },
      ctx,
    ),
  ).toMatchObject({ ok: false, error: { code: "invalid_input" } });
  expect(loads.reload).not.toHaveBeenCalled();
  expect(startTrim).not.toHaveBeenCalled();
});

it.each([
  { status: "failed", reason: "The report's shop time zone does not match America/Los_Angeles" },
  { status: "running" },
] as const)("blocks an unfinished or unclassified $status preview", async (result) => {
  const { ctx, get, preview, loads, startTrim } = await setup();
  get.mockResolvedValueOnce({
    ...preview,
    ...result,
  });
  expect(
    await runCommand(
      "load.history.trim.apply",
      { ...PREVIEW, preview: "preview", projectCheck: "check" },
      ctx,
    ),
  ).toMatchObject({ ok: false, error: { code: "conflict" } });
  expect(loads.reload).not.toHaveBeenCalled();
  expect(startTrim).not.toHaveBeenCalled();
});

it("requires a fresh preview if the published source warnings change", async () => {
  const { ctx, loads, startTrim, clientYaml } = await setup();
  if (!ctx.sources) {
    throw new Error("Expected a Pipelines contract.");
  }
  const before = await clientYaml();
  await setTrimSources(ctx.sources.contract, ["shopify_orders"], {
    shopify_orders: ["New consequences."],
  });
  expect(
    await runCommand(
      "load.history.trim.apply",
      { ...PREVIEW, preview: "preview", projectCheck: "check" },
      ctx,
    ),
  ).toMatchObject({ ok: false, error: { code: "conflict" } });
  expect(startTrim).not.toHaveBeenCalled();
  expect(loads.reload).not.toHaveBeenCalled();
  expect(await clientYaml()).toBe(before);
});

it("rejects an expired review without changing the cutoff", async () => {
  const { ctx, get, preview, loads, startTrim } = await setup();
  get.mockResolvedValueOnce({
    ...preview,
    endedAt: new Date(ctx.now().getTime() - 16 * 60_000).toISOString(),
  });
  expect(
    await runCommand(
      "load.history.trim.apply",
      { ...PREVIEW, preview: "preview", projectCheck: "check" },
      ctx,
    ),
  ).toMatchObject({
    ok: false,
    error: { code: "conflict" },
  });
  expect(loads.reload).not.toHaveBeenCalled();
  expect(startTrim).not.toHaveBeenCalled();
});

it.each(CONTRACTS)(
  "updates only the reviewed source cutoff on Pipelines $version",
  async ({ sources, resource }) => {
    const { ctx, read, loads, startTrim, clientYaml, preview, get } = await setup(
      undefined,
      sources,
    );
    const confirmed = { ...PREVIEW, preview: "preview", projectCheck: "check" };
    expect(
      await runCommand("load.history.trim.apply", { ...confirmed, cutoff: "2026-02-01" }, ctx),
    ).toMatchObject({ ok: false, error: { code: "conflict" } });
    expect(loads.reload).not.toHaveBeenCalled();
    expect(startTrim).not.toHaveBeenCalled();
    const history = await read(LOAD);
    if (history.days === undefined) {
      throw new Error("fixture has no history days");
    }
    read
      .mockResolvedValueOnce(history)
      .mockResolvedValue({ ...history, days: { ...history.days, first: PREVIEW.cutoff } });
    startTrim.mockResolvedValue({ id: "apply", status: "queued" });
    expect(await runCommand("load.history.trim.apply", confirmed, ctx)).toMatchObject({
      ok: true,
      result: { run: { id: "apply" } },
    });
    expect(await clientYaml()).toContain(`history_start: "${PREVIEW.cutoff}"`);
    expect(await clientYaml()).toContain(`retain_from: ${PREVIEW.cutoff}`);
    expect(await clientYaml()).toContain("refresh: hourly");
    expect(loads.reload.mock.calls[0]?.[0]).toMatchObject({ location: "ingestion", only: LOAD });
    expect(startTrim.mock.calls[0]?.[0].settings).toMatchObject({
      mode: "apply",
      preview_run_id: preview.id,
    });
    const tags = startTrim.mock.calls[0]?.[0].tags;
    expect(tags).toHaveProperty("dipper/trim-apply", `shopify_orders/${PREVIEW.cutoff}`);
    expect(tags?.["analytics/exclusive-resource"]).toBe(resource);
    expect(Object.hasOwn(tags ?? {}, "analytics/exclusive-resource")).toBe(resource !== undefined);
    expect(get).toHaveBeenCalledWith("check", ctx.signal);
  },
);

it("shows an unconfirmed saved cutoff after launch failure and retries without saving again", async () => {
  const { ctx, read, loads, startTrim, get, preview, detail, latestTrim, trimRevisions } =
    await setup();
  const history = await read(LOAD);
  if (history.days === undefined) {
    throw new Error("fixture has no history days");
  }
  read
    .mockResolvedValueOnce(history)
    .mockResolvedValue({ ...history, days: { ...history.days, first: PREVIEW.cutoff } });
  startTrim.mockRejectedValueOnce(new CommandError("upstream", "Dagster could not start the trim"));
  const confirmed = { ...PREVIEW, preview: "preview", projectCheck: "check" };
  expect(await runCommand("load.history.trim.apply", confirmed, ctx)).toMatchObject({
    ok: false,
  });
  expect(await runCommand("load.history", { load: LOAD }, ctx)).toMatchObject({
    ok: true,
    result: { trimPending: true, retainFrom: PREVIEW.cutoff },
  });
  const revision = await headCommit(ctx.repoDir);
  if (revision === undefined) {
    throw new Error("fixture has no cutoff commit");
  }
  trimRevisions.mockResolvedValue({
    revision,
    warningsDigest: warningsDigest(TEST_ORDER_WARNINGS),
  });
  startTrim.mockResolvedValueOnce({ id: "retry", status: "queued" });
  expect(await runCommand("load.history.trim.apply", confirmed, ctx)).toMatchObject({
    ok: true,
    result: { run: { id: "retry" } },
  });
  expect(loads.list).toHaveBeenCalledWith(ctx.signal, LOAD);
  expect(loads.reload).toHaveBeenCalledTimes(1);
  expect(await headCommit(ctx.repoDir)).toBe(revision);
  latestTrim.mockResolvedValue({ id: "retry", status: "succeeded" });
  get.mockResolvedValue({
    ...preview,
    id: "retry",
    reported: [
      { step: "trim_history", details: { ...detail, mode: "apply", receipt_run: "retry" } },
    ],
  });
  expect(await runCommand("load.history", { load: LOAD }, ctx)).toMatchObject({
    ok: true,
    result: { trimRun: { id: "retry" }, retainFrom: PREVIEW.cutoff },
  });
  expect(latestTrim).toHaveBeenCalledWith("shopify_orders", PREVIEW.cutoff, ctx.signal);
});

async function laterHistoryStart() {
  const made = await setup();
  const { ctx, read, clientYaml } = made;
  const first = "2026-07-01";
  const yaml = (await clientYaml()).replace("2025-01-01", first);
  await writeFile(join(ctx.repoDir, "client.yaml"), yaml);
  const history = await read(LOAD);
  if (history.days === undefined) {
    throw new Error("fixture has no history days");
  }
  read.mockResolvedValue({ ...history, days: { ...history.days, first } });
  return { ...made, first };
}

it.each(["before review", "after review"])("will not lower a cutoff saved %s", async (when) => {
  const { ctx, clientYaml, get, loads, startTrim, preview } = await laterHistoryStart();
  const changed = `${await clientYaml()}    retain_from: "2026-02-01"\n`;
  const save = async () => writeFile(join(ctx.repoDir, "client.yaml"), changed);
  if (when === "before review") {
    await save();
  } else {
    // Simulate a concurrent edit while the reviewed runs are being verified.
    get.mockImplementationOnce(async () => {
      await save();
      return preview;
    });
  }
  const confirmed = { ...PREVIEW, preview: "preview", projectCheck: "check" };
  expect(await runCommand("load.history.trim.apply", confirmed, ctx)).toMatchObject({
    ok: false,
    error: { code: "invalid_input", message: "A history trim cannot lower the saved cutoff." },
  });
  expect(get.mock.calls.map(([id]) => id)).toEqual(
    when === "before review" ? [] : ["preview", "check"],
  );
  expect(await clientYaml()).toBe(changed);
  expect(loads.reload).not.toHaveBeenCalled();
  expect(startTrim).not.toHaveBeenCalled();
});

it("restores the previous settings if Dagster still reports the old first day", async () => {
  const { ctx, clientYaml, loads, startTrim, read } = await setup();
  const before = await clientYaml();
  const confirmed = { ...PREVIEW, preview: "preview", projectCheck: "check" };
  const result = await runCommand("load.history.trim.apply", confirmed, ctx);
  if (result.ok) {
    throw new Error("Expected the stale first day to prevent the trim.");
  }
  expect(result.error.code).toBe("upstream");
  expect(result.error.message).toContain("the reviewed first day");
  expect(await clientYaml()).toBe(before);
  expect(loads.reload.mock.calls.map(([until]) => until.only)).toEqual([LOAD, LOAD]);
  // A cutoff rollback reloads the restored file without reviewing the trim again.
  expect(read).toHaveBeenCalledTimes(2);
  expect(startTrim).not.toHaveBeenCalled();
});

it("keeps a later history start when there are no rows to remove", async () => {
  const { first, startTrim, clientYaml, preview, detail, get, ctx } = await laterHistoryStart();
  get.mockResolvedValueOnce({
    ...preview,
    reported: [{ step: "trim_history", details: { ...detail, "removed:orders": "0" } }],
  });
  startTrim.mockResolvedValue({ id: "apply", status: "queued" });
  expect(
    await runCommand(
      "load.history.trim.apply",
      { ...PREVIEW, preview: "preview", projectCheck: "check" },
      ctx,
    ),
  ).toMatchObject({ ok: true });
  expect(await clientYaml()).toContain(`history_start: "${first}"`);
  expect(await clientYaml()).toContain(`retain_from: ${PREVIEW.cutoff}`);
});

it("shows the counts and receipt in a partial report but refuses to rebuild from it", async () => {
  const { ctx, get, loads, trimBuild, preview, detail } = await setup();
  const applied: OneRun = {
    ...preview,
    id: "trim",
    reported: [
      { step: "another_step", details: detail },
      {
        step: "trim_history",
        details: {
          mode: "apply",
          source: detail.source,
          cutoff: detail.cutoff,
          receipt_run: "trim",
          "removed:orders": "0",
          "removed:negative": "-2",
          "removed:fraction": "0.5",
          "removed:unsafe": "9007199254740992",
        },
      },
    ],
  };
  get.mockResolvedValue(applied);
  const status = await runCommand("load.history.trim.status", { run: "trim" }, ctx);
  if (!status.ok || !Value.Check(TrimStatus, status.result)) {
    throw new Error("Expected the partial report.");
  }
  expect(status.result.rows).toEqual({ orders: 0 });
  expect(status.result.receipt).toBe("trim");
  expect(status.result.appliedBy).toBe(ctx.person.email);
  expect(status.result.cutoff).toBeUndefined();
  expect(status.result.timeZone).toBeUndefined();
  expect(trimBuild).toHaveBeenCalledTimes(1);
  expect(await runCommand("load.history.trim.rebuild", { run: "trim" }, ctx)).toMatchObject({
    ok: false,
    error: { code: "conflict" },
  });
  expect(trimBuild).toHaveBeenCalledTimes(1);
  expect(loads.start).not.toHaveBeenCalled();
});

it("starts one build from a receipt and retries only the build", async () => {
  const { ctx, loads, startTrim, trimBuild, get, preview, detail } = await setup();
  const applied: OneRun = {
    ...preview,
    id: "trim",
    reported: [
      { step: "trim_history", details: { ...detail, mode: "apply", receipt_run: "trim" } },
    ],
  };
  get.mockResolvedValue(applied);
  trimBuild
    .mockResolvedValueOnce(undefined)
    .mockResolvedValueOnce({ id: "existing", status: "running" })
    .mockResolvedValue({ id: "existing", status: "failed" });
  loads.start.mockResolvedValue({ id: "fresh", status: "queued" });
  const run = async () => runCommand("load.history.trim.rebuild", { run: "trim" }, ctx);
  await withWriteLock(ctx.repoDir, async () => {
    expect(await run()).toMatchObject({ ok: true, result: { run: { id: "fresh" } } });
  });
  expect(await run()).toMatchObject({ ok: true, result: { run: { id: "existing" } } });
  expect(await run()).toMatchObject({ ok: false, error: { code: "conflict" } });
  expect(
    await runCommand("load.history.trim.rebuild", { run: "trim", retry: true }, ctx),
  ).toMatchObject({ ok: true });
  expect(loads.start).toHaveBeenCalledTimes(2);
  const job = loads.start.mock.calls[0]?.[0];
  expect(job?.load).toBe("dbt_build");
  expect(job?.tags[AFTER_TRIM]).toBe("trim");
  expect(startTrim).not.toHaveBeenCalled();
});

it("reconciles a completed apply from Dagster after a restart without retrying a failed build", async () => {
  const { ctx, loads, startTrim, trimBuild, get, preview, detail } = await setup();
  const job = (id: string, mode: string, receipt_run: string): OneRun => ({
    ...preview,
    id,
    reported: [{ step: "trim_history", details: { ...detail, mode, receipt_run } }],
  });
  const runs = new Map<string, OneRun>([
    ["trim", job("trim", "apply", "trim")],
    ["alias", job("alias", "apply", "trim")],
    ["preview", job("preview", "preview", "preview")],
    ["mismatch", job("mismatch", "apply", "mismatch")],
    ["failed", { ...job("failed", "apply", "failed"), status: "failed" }],
    ["other", { ...job("other", "apply", "other"), job: TRIM_CHECK_JOB }],
  ]);
  get.mockImplementation(async (id) => Promise.resolve(runs.get(id)));
  const builds = new Map<string, { id: string; status: "failed" }>([
    ["previous", { id: "previous-build", status: "failed" }],
  ]);
  trimBuild.mockImplementation(async (id) => Promise.resolve(builds.get(id)));
  loads.start.mockImplementation(async () => {
    builds.set("trim", { id: "build", status: "failed" });
    return Promise.resolve({ id: "build", status: "queued" });
  });
  const reportError = vi.fn();
  const reconcile = () =>
    reconcileTrimBuilds({
      async *applies() {
        for (const id of await Promise.resolve([...runs.keys(), "previous"])) {
          yield {
            id,
            startedBy: ctx.person.email,
            applyKey: id === "mismatch" ? "another_source/2026-01-01" : "shopify_orders/2026-01-01",
          };
        }
      },
      read: get,
      buildFor: trimBuild,
      contextOf: async () => Promise.resolve(ctx),
      reportError,
    });
  expect(await reconcile()()).toBe(1);
  expect(await reconcile()()).toBe(0);
  expect(loads.start).toHaveBeenCalledTimes(1);
  expect(loads.start.mock.calls[0]?.[0].tags[AFTER_TRIM]).toBe("trim");
  expect(startTrim).not.toHaveBeenCalled();
  expect(reportError).not.toHaveBeenCalled();
});

it("keeps a trim pending until the run and owner are available, then handles it once", async () => {
  const { ctx, loads, startTrim, trimBuild, get, preview, detail } = await setup();
  const apply = { id: "trim", startedBy: ctx.person.email, applyKey: "shopify_orders/2026-01-01" };
  const unavailable = new Error("Build lookup unavailable");
  trimBuild.mockRejectedValueOnce(unavailable).mockResolvedValue(undefined);
  get.mockResolvedValueOnce(undefined).mockResolvedValue({
    ...preview,
    id: apply.id,
    reported: [
      { step: "trim_history", details: { ...detail, mode: "apply", receipt_run: apply.id } },
    ],
  });
  const contextOf = vi
    .fn<(email: string) => Promise<typeof ctx | undefined>>()
    .mockResolvedValueOnce(undefined)
    .mockResolvedValue(ctx);
  loads.start.mockResolvedValue({ id: "build", status: "queued" });
  const reportError = vi.fn();
  const pass = reconcileTrimBuilds({
    async *applies() {
      yield await Promise.resolve(apply);
    },
    read: get,
    buildFor: trimBuild,
    contextOf,
    reportError,
  });
  expect(await pass()).toBe(0);
  expect(reportError).toHaveBeenCalledWith(unavailable);
  expect(await pass()).toBe(0);
  expect(contextOf).not.toHaveBeenCalled();
  expect(await pass()).toBe(0);
  expect(loads.start).not.toHaveBeenCalled();
  expect(await pass()).toBe(1);
  expect(contextOf).toHaveBeenCalledWith(apply.startedBy);
  trimBuild.mockClear();
  expect(await pass()).toBe(0);
  expect(trimBuild).not.toHaveBeenCalled();
  expect(loads.start).toHaveBeenCalledTimes(1);
  expect(startTrim).not.toHaveBeenCalled();
});
