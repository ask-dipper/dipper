// The only way to prepare a lake copy is a separately reviewed, named Pipelines run.
import { writeFile } from "node:fs/promises";
import { expect, it, onTestFinished, vi } from "bun:test";
import Type from "typebox";
import { Value } from "typebox/value";
import { AUTO_ALLOW_POLICY, batchRefusal } from "../auto-allow.ts";
import type { Context } from "../command.ts";
import { readConfig } from "../config.ts";
import { dagsterPorts } from "../dagster/client.ts";
import { jobReplies, startFakeDagster } from "../dagster/fake.ts";
import started from "../dagster/fixtures/started.json" with { type: "json" };
import type { ActiveRun, Runs } from "../loads/run-reader.ts";
import { commands, commandsFor, runCommand } from "../registry.ts";
import { isGrantable } from "../routines/grants.ts";
import { contractWithoutConnectors, setUp } from "../test/sources.ts";
import { sourcesOf } from "../sources/setup.ts";

const PREVIEW = "lake.move.preview";
const START = "lake.move.start";
const relocation = {
  move_job: "lake_move",
  rollback_job: "lake_rollback",
  confirmation_setting: "confirm",
  bucket_env: "DUCKLAKE_MOVE_BUCKET",
  host_command: "lake-cutover",
};
const contract = (capability: object) =>
  JSON.stringify({
    ...contractWithoutConnectors(),
    ducklake_relocation: capability,
  });
const flight = (job: string, status: ActiveRun["status"] = "running"): ActiveRun => ({
  id: "busy",
  job,
  status,
  queuedAt: "2026-11-18T13:00:00.000Z",
});

async function lake(email?: string) {
  const { context: base, loads } = await setUp(email);
  const { contract: path, settingsDir } = sourcesOf(base);
  await writeFile(path, contract(relocation));
  const sources = readConfig({
    DIPPER_REPO: base.repoDir,
    DIPPER_CUBE_URL: base.cube.apiUrl,
    DIPPER_CUBE_SECRET: base.cube.secret,
    DIPPER_PIPELINES_CONTRACT: path,
    DIPPER_SOURCE_SETTINGS_DIR: settingsDir,
  }).sources;
  const active = vi.fn<Runs["active"]>().mockResolvedValue({ runs: [] });
  const start = vi.fn().mockResolvedValue({ id: "copy", status: "running" });
  const select = vi
    .fn()
    .mockResolvedValue({ location: "ingestion", repository: "analytics", start });
  const context: Context = {
    ...base,
    sources,
    warehouse: { kind: "ducklake" },
    lakeMoves: select,
    runs: { active, get: vi.fn(), history: vi.fn(), logs: vi.fn(), cancel: vi.fn() },
  };
  return { context, select, start, active, loads, path };
}

async function review(context: Context, direction = "bucket") {
  const preview = await runCommand(PREVIEW, { direction }, context);
  expect(preview).toMatchObject({ ok: true, result: { direction } });
  const { version } = Value.Parse(
    Type.Object({ version: Type.String() }),
    preview.ok && preview.result,
  );
  return { direction, confirm: true, version };
}

it("offers only configured DuckLake moves, and only to developers on the developer MCP profile", async () => {
  const { context, select } = await lake();
  const names = (as: Context) =>
    commandsFor(as)
      .map((c) => c.name)
      .filter((name) => name.startsWith("lake."));
  const reader = { name: "mcp", scope: "read", profile: "developer" } as const;
  expect(names(context)).toEqual([PREVIEW, START]);
  expect(names({ ...context, surface: reader })).toEqual([PREVIEW]);
  expect(names({ ...context, surface: { ...reader, scope: "write" } })).toEqual([PREVIEW, START]);
  for (const other of [
    { ...context, sources: undefined },
    { ...context, lakeMoves: undefined },
    { ...context, warehouse: { kind: "snowflake" } },
  ]) {
    expect(names(other)).toEqual([]);
    expect(await runCommand(PREVIEW, { direction: "bucket" }, other)).toMatchObject({
      ok: false,
      error: { code: "not_set_up" },
    });
  }
  const analyst = {
    ...context,
    surface: { ...reader, scope: "write", profile: "analyst" },
  } as const;
  expect(names(analyst)).toEqual([]);
  expect(await runCommand(PREVIEW, { direction: "disk" }, analyst)).toMatchObject({
    ok: false,
    error: { code: "unknown_command" },
  });
  for (const email of ["sam@acme.com", "maya@acme.com"]) {
    const caller = (await lake(email)).context;
    expect(names(caller)).toEqual([]);
    for (const name of [PREVIEW, START]) {
      expect(await runCommand(name, {}, caller)).toMatchObject({
        ok: false,
        error: { code: "forbidden" },
      });
    }
  }
  expect(select).not.toHaveBeenCalled();
});

it("binds a confirmation to this direction, developer, workspace, job and fresh preview", async () => {
  const { context, select, start, path } = await lake();
  const plan = await review(context);
  expect(start).not.toHaveBeenCalled();
  for (const change of [
    { confirm: false },
    { confirm: undefined },
    { path: "elsewhere" },
    { version: "" },
    { direction: "elsewhere" },
  ]) {
    expect(await runCommand(START, { ...plan, ...change }, context)).toMatchObject({
      ok: false,
      error: { code: "invalid_input" },
    });
  }
  for (const caller of [
    { ...context, person: { ...context.person, email: "another@acme.com" } },
    { ...context, now: () => new Date(context.now().getTime() + 16 * 60_000) },
  ]) {
    expect(await runCommand(START, plan, caller)).toMatchObject({
      ok: false,
      error: { code: "conflict" },
    });
  }
  expect(await runCommand(START, { ...plan, direction: "disk" }, context)).toMatchObject({
    ok: false,
    error: { code: "conflict" },
  });
  select.mockResolvedValueOnce({ location: "other", repository: "analytics", start });
  expect(await runCommand(START, plan, context)).toMatchObject({
    ok: false,
    error: { code: "conflict" },
  });
  await writeFile(path, contract({ ...relocation, move_job: "other" }));
  expect(await runCommand(START, plan, context)).toMatchObject({
    ok: false,
    error: { code: "not_set_up" },
  });
  expect(start).not.toHaveBeenCalled();
});

it.each(["lake_move", "lake_rollback", "shopify_orders_dlt_load", "dbt_build"])(
  "rechecks the queue for %s after preview",
  async (job) => {
    const { context, active, start } = await lake();
    const plan = await review(context);
    for (const status of ["running", "queued"] as const) {
      active.mockResolvedValue({ runs: [flight(job, status)] });
      expect(await runCommand(START, plan, context)).toMatchObject({
        ok: false,
        error: { code: "conflict" },
      });
      expect(await runCommand(PREVIEW, { direction: "disk" }, context)).toMatchObject({
        ok: false,
        error: { code: "conflict" },
      });
    }
    expect(start).not.toHaveBeenCalled();
  },
);

it("serializes simultaneous confirmations and never starts through the load runner", async () => {
  const { context, start, active, loads } = await lake();
  active.mockResolvedValue({ runs: [flight("bigquery_estimate")] });
  const plan = await review(context);
  start.mockImplementation( async () => {
    active.mockResolvedValue({ runs: [flight("lake_move", "queued")] });
    return Promise.resolve({ id: "copy", status: "queued" });
  });
  const replies = await Promise.all([
    runCommand(START, plan, context),
    runCommand(START, plan, context),
  ]);
  expect(replies.filter((r) => r.ok)).toHaveLength(1);
  expect(replies).toContainEqual<unknown>(expect.objectContaining({ ok: false }));
  expect(start).toHaveBeenCalledTimes(1);
  expect(loads.start).not.toHaveBeenCalled();
});

it("requires its own question every time, even in a routine", () => {
  const command = commands.find((c) => c.name === START);
  if (!command) {
    throw new Error("Missing lake move command");
  }
  expect(AUTO_ALLOW_POLICY[START]).toBe("never");
  expect(isGrantable({ command: START })).toBe(false);
  expect(batchRefusal(command, {})).toContain("on its own");
});

function operation(name: string, type = "Bool") {
  const configType = { fields: [{ name: "confirm", isRequired: true, configTypeKey: type }] };
  const job = {
    name,
    tags: [{ key: "analytics/startable", value: "true" }],
    runs: [],
    schedules: [],
    solidHandles: [
      { solid: { name: "prepare_lake_files", definition: { configField: { configType } } } },
    ],
  };
  const repo = {
    name: "analytics",
    location: { name: "ingestion" },
    partitionSets: [],
    pipelines: [job],
  };
  return jobReplies({ data: { repositoriesOrError: { nodes: [repo] } } }, name);
}

it.each([
  ["bucket", "lake_move"],
  ["disk", "lake_rollback"],
])("prepares %s via %s, with only the Pipelines confirmation and actor", async (direction, job) => {
  const { context } = await lake();
  const dagster = await startFakeDagster();
  onTestFinished(() => {
    dagster.close();
  });
  const caller = { ...context, lakeMoves: dagsterPorts(dagster.url).lakeMoves };
  dagster.replies.push(...operation(job), ...operation(job), { body: started });
  const plan = await review(caller, direction);
  expect(dagster.received).toHaveLength(2);
  expect(await runCommand(START, plan, caller)).toMatchObject({
    ok: true,
    result: { direction, run: { status: "queued" } },
  });
  expect(dagster.received.at(-1)?.variables).toEqual({
    params: {
      selector: { repositoryLocationName: "ingestion", repositoryName: "analytics", jobName: job },
      runConfigData: { ops: { prepare_lake_files: { config: { confirm: true } } } },
      executionMetadata: {
        tags: [
          { key: "dipper/started-by", value: "omar@acme.com" },
          { key: "dipper/surface", value: "web" },
        ],
      },
    },
  });
});

it("refuses an absent job or one without a required boolean confirmation", async () => {
  const { context } = await lake();
  const dagster = await startFakeDagster();
  onTestFinished(() => {
    dagster.close();
  });
  const caller = { ...context, lakeMoves: dagsterPorts(dagster.url).lakeMoves };
  dagster.replies.push(
    { body: { data: { repositoriesOrError: { __typename: "RepositoryConnection", nodes: [] } } } },
    ...operation("lake_move", "String"),
  );
  for (const direction of ["disk", "bucket"]) {
    expect(await runCommand(PREVIEW, { direction }, caller)).toMatchObject({
      ok: false,
      error: { code: "not_set_up" },
    });
  }
  expect(dagster.received).toHaveLength(3);
});

it("returns a usable preview through chat and developer MCP without the pii scope", async () => {
  const { context, start } = await lake();
  const readOnly = { name: "mcp", profile: "developer", scope: "read" } as const;
  for (const surface of [{ name: "chat" }, { ...readOnly, scope: "write" }] as const) {
    const caller = { ...context, surface };
    const plan = await review(caller, "disk");
    expect(await runCommand(START, plan, { ...caller, surface: readOnly })).toMatchObject({
      ok: false,
      error: { code: "forbidden" },
    });
    expect(await runCommand(START, plan, caller)).toMatchObject({
      ok: true,
      result: { direction: "disk", run: { id: "copy" } },
    });
    expect(start).toHaveBeenLastCalledWith({
      "dipper/started-by": "omar@acme.com",
      "dipper/surface": surface.name,
    });
  }
  expect(start).toHaveBeenCalledTimes(2);
});
