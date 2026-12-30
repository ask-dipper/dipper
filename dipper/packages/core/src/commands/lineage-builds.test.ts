// lineage.builds against a fake Dagster: what it asks, what it reads, and who may run it.
import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import type { Context } from "../command.ts";
import { dagsterReads } from "../dagster/client.ts";
import { startFakeDagster, type FakeDagster } from "../dagster/fake.ts";
import { runCommand } from "../registry.ts";
import { at, ATTRIBUTION, model, reportWith, SALES } from "../test/build-runs.ts";
import { contextIn } from "../test/client-repo.ts";
import { fakeCube } from "../test/fake-cube.ts";

const fake = fakeCube();
let dagster: FakeDagster;

beforeEach(async () => {
  dagster = await startFakeDagster();
});

afterEach(() => {
  dagster.close();
});

const seconds = (time: string): number => new Date(at(time)).getTime() / 1000;

/** One of Dagster's own replies: a run with the events a build leaves. */
const listed = (runId: string, event: object, more: object = {}) => ({
  runId,
  status: "SUCCESS",
  jobName: "dbt_build",
  creationTime: seconds("09:58"),
  startTime: seconds("10:00"),
  endTime: seconds("10:06"),
  hasTerminatePermission: true,
  tags: [{ key: "analytics/after-loads", value: "orders_load" }],
  eventConnection: { cursor: "1", hasMore: false, events: [event] },
  ...more,
});

const label = (report: unknown) => [
  { label: "kept_tables", intValue: 1 },
  { label: "model_results", jsonString: JSON.stringify(report) },
];
const passed = (report: unknown) => ({
  __typename: "ExecutionStepOutputEvent",
  stepKey: "build_dbt_project",
  metadataEntries: label(report),
});
const broke = (report: unknown) => ({
  __typename: "ExecutionStepFailureEvent",
  stepKey: "build_dbt_project",
  failureMetadata: { description: "select secret from x", metadataEntries: label(report) },
});

const reply = (...results: object[]) => ({
  body: { data: { runsOrError: { __typename: "Runs", results } } },
});

const context = (email = "omar@acme.com", more: Partial<Context> = {}): Context => ({
  ...contextIn("/nowhere", email, fake.cube),
  dagster: dagsterReads(dagster.url),
  now: () => new Date(at("18:00")),
  ...more,
});

describe("lineage.builds", () => {
  it("reads the last day's builds, passed and failed, with no words of dbt's own", async () => {
    const report = reportWith({ models: [model(SALES)], unchanged: [ATTRIBUTION] });
    const failed = reportWith({ models: [model(ATTRIBUTION, { status: "failed" })] });
    dagster.replies.push(
      reply(listed("b", broke(failed), { status: "FAILURE" }), listed("a", passed(report))),
      reply(),
    );

    const answer = await runCommand("lineage.builds", {}, context());

    expect(answer).toMatchObject({
      ok: true,
      result: {
        since: "2026-11-17T18:00:00.000Z",
        until: "2026-11-18T18:00:00.000Z",
        available: true,
        runs: [
          { id: "b", status: "failed", counts: { failed: 1 } },
          { id: "a", status: "succeeded", queueSeconds: 120, counts: { built: 1, unchanged: 1 } },
        ],
      },
    });
    expect(JSON.stringify(answer)).not.toContain("secret");
    expect(dagster.received[0]?.variables).toMatchObject({
      filter: {
        pipelineName: "dbt_build",
        updatedAfter: seconds("18:00") - 86400,
        createdBefore: seconds("18:00"),
      },
    });
  });

  it("reads page after page, and stops at the runs it already has", async () => {
    const full = Array.from({ length: 25 }, (_, index) =>
      listed(`run-${String(index)}`, passed(reportWith())),
    );
    dagster.replies.push(reply(...full), reply(...full.slice(-1)), reply());

    const answer = await runCommand("lineage.builds", {}, context());

    expect(answer).toMatchObject({ ok: true, result: { truncated: false } });
    expect(dagster.received[1]?.variables).toMatchObject({ cursor: "run-24" });
    expect(dagster.received).toHaveLength(3);
  });

  it("reads one run by its id, whatever its age", async () => {
    dagster.replies.push(reply(listed("a", passed(reportWith({ models: [model(SALES)] })))));

    const answer = await runCommand("lineage.builds", { run: "a" }, context());

    expect(answer).toMatchObject({ ok: true, result: { attempts: [{ node: "model:fct_sales" }] } });
    expect(dagster.received[0]?.variables).toMatchObject({ filter: { runIds: ["a"] } });
  });

  it("says a run that isn't there isn't", async () => {
    dagster.replies.push(reply());

    expect(await runCommand("lineage.builds", { run: "zz" }, context())).toMatchObject({
      ok: false,
      error: { code: "not_found" },
    });
  });

  it("marks a report in a form it doesn't know, rather than guess", async () => {
    dagster.replies.push(reply(listed("a", passed({ ...reportWith(), format: 2 }))), reply());

    const answer = await runCommand("lineage.builds", {}, context());

    expect(answer).toMatchObject({ ok: true, result: { available: false, models: [] } });
    expect(JSON.stringify(answer)).toContain("Update Dipper");
  });

  it("answers without a Dagster, or when it fails, with the reason", async () => {
    const { dagster: _, ...none } = context();
    dagster.replies.push({ status: 503, body: {} });

    const alone = await runCommand("lineage.builds", {}, none);
    const down = await runCommand("lineage.builds", {}, context());

    expect(alone).toMatchObject({ ok: true, result: { available: false } });
    expect(JSON.stringify(alone)).toContain("no Dagster");
    expect(down).toMatchObject({ ok: true, result: { available: false } });
    expect(JSON.stringify(down)).toContain("503");
  });

  it.each([
    ["a start too far back", { since: "2026-11-01T00:00:00Z" }],
    ["a start after its end", { since: at("17:00"), until: at("16:00") }],
    ["a time that isn't one", { since: "yesterday" }],
  ])("refuses %s", async (_, input) => {
    expect(await runCommand("lineage.builds", input, context())).toMatchObject({
      ok: false,
      error: { code: "invalid_input" },
    });
  });

  it("answers no one who may not read the warehouse, and asks Dagster nothing", async () => {
    expect(await runCommand("lineage.builds", {}, context("li@acme.com"))).toMatchObject({
      ok: false,
      error: { code: "forbidden" },
    });
    expect(dagster.received).toEqual([]);
  });
});
