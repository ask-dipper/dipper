// A client whose toolkit Dipper can't read (concept/connectors.md#the-standard-library): source and
// load commands name the reason and the fix, and everything else runs as before.
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "bun:test";
import Type from "typebox";
import { Value } from "typebox/value";
import type { Context } from "../command.ts";
import { readConfig } from "../config.ts";
import { memoryAudit } from "../usage/audit.ts";
import { contextFor } from "../context.ts";
import { startFakeDagster } from "../dagster/fake.ts";
import { LineageGraph } from "../lineage/schema.ts";
import { runCommand } from "../registry.ts";
import { fakeCube } from "../test/fake-cube.ts";
import { NO_SOURCES } from "../test/sources.ts";
import { clientRepoWith } from "../test/client-repo.ts";

/** The parts of an older toolkit's contract.json that Dipper read, whose jobs have no role tag. */
const OLD = {
  client_yaml: { settings: { sources: [] } },
  startable_jobs: { by_source: {} },
  secrets_folder: { files: {} },
};

const fake = fakeCube((cube) => {
  cube.members.set("everyone", [{ name: "orders.count", kind: "measure", type: "number" }]);
  cube.replies.push({
    annotation: {
      measures: { "orders.count": { title: "Orders", type: "number" } },
      dimensions: {},
      timeDimensions: {},
    },
    data: [{ "orders.count": "3" }],
  });
});

/** Where no Dagster answers. */
const DOWN = "http://127.0.0.1:1";

/** The context the server builds for a developer of a client with this pin and contract. */
async function pinning(
  version: string,
  published: object = OLD,
  dagsterUrl = DOWN,
): Promise<{ context: Context; contract: string }> {
  const repoDir = await clientRepoWith("toolkit.env", `TOOLKIT_VERSION=${version}\n`, false);
  await writeFile(
    join(repoDir, "dipper.config.yaml"),
    "timezone: America/New_York\nweek_start: monday\n",
  );
  const folder = await mkdtemp(join(tmpdir(), "dipper-old-toolkit-"));
  const contract = join(folder, "contract.json");
  await writeFile(contract, JSON.stringify(published));
  const config = readConfig({
    DIPPER_REPO: repoDir,
    DIPPER_CUBE_URL: fake.cube.apiUrl,
    DIPPER_CUBE_SECRET: fake.cube.secret,
    DIPPER_DAGSTER_URL: dagsterUrl,
    DIPPER_CONNECTORS_CONTRACT: contract,
    DIPPER_SOURCE_SETTINGS_DIR: folder,
    CUBEJS_DB_DUCKDB_EXTENSIONS: "ducklake",
  });
  const context = await contextFor(config, "omar@acme.com", { name: "web", via: "session" });
  return { context: { ...context, audit: memoryAudit() }, contract };
}

describe("a client below the oldest toolkit Dipper reads", () => {
  it("still reports the pinned version under connectors in stack.get", async () => {
    const { context } = await pinning("7.2.0");
    expect(await runCommand("stack.get", {}, context)).toMatchObject({
      ok: true,
      result: { connectors: { pinned: "7.2.0" } },
    });
  });

  it.each([
    ["source.list", {}],
    ["source.tables", {}],
    ["source.add", { source: "klaviyo" }],
    ["load.list", {}],
    ["load.start", { load: "klaviyo_load" }],
  ])("%s names the client's version and the fix", async (command, input) => {
    const { context } = await pinning("7.2.0");
    expect(await runCommand(command, input, context)).toMatchObject({
      ok: false,
      error: {
        code: "not_set_up",
        message:
          "This workspace runs Dipper Connectors 7.2.0, and Dipper's source and load commands need 7.3.0 or later. Whoever hosts the workspace builds a newer toolkit, sets TOOLKIT_VERSION to it in the client repo's toolkit.env and restarts. Queries and apps still work.",
      },
    });
  });

  it.each([
    ["query.run", { measures: ["orders.count"] }],
    ["lineage.get", {}],
    ["toolkit.get", {}],
  ])("%s still works", async (command, input) => {
    const { context } = await pinning("7.2.0");
    expect(await runCommand(command, input, context)).toMatchObject({ ok: true });
  });

  it("lineage.get says why load health is missing, and calls no source fresh", async () => {
    const dagster = await startFakeDagster();
    const asset = (key: string, kind: string, job: string) => ({
      assetKey: { path: key.split("/") },
      groupName: "klaviyo",
      description: null,
      kinds: [kind],
      jobNames: [job],
      dependencyKeys: [],
      assetMaterializations: [{ runId: "run", timestamp: String(Date.now()), metadataEntries: [] }],
    });
    dagster.replies.push({
      body: {
        data: {
          assetNodes: [
            asset("raw/klaviyo/events", "dlt", "klaviyo_load"),
            asset("staging/stg_klaviyo__events", "dbt", "dbt_build"),
          ],
        },
      },
    });
    const { context } = await pinning("7.2.0", OLD, dagster.url);
    const answer = await runCommand("lineage.get", {}, context);
    dagster.close();
    const graph = Value.Parse(Type.Object({ result: LineageGraph }), answer).result;
    expect(graph.dagsterConnected).toBe(true);
    expect(graph.dagsterWarning).toContain("This workspace runs Dipper Connectors 7.2.0");
    const built = graph.nodes.filter((node) => node.dagster !== undefined);
    expect(built.map(({ id, freshness }) => [id, freshness])).toEqual([
      ["raw:raw/klaviyo/events", undefined],
      ["model:stg_klaviyo__events", undefined],
    ]);
  });

  it.each([
    ["isn't set up", undefined, undefined],
    ["is down", DOWN, `Can't reach Dagster at ${DOWN}.`],
  ])("lineage.get says why staging is missing when Dagster %s", async (_, url, dagsterWarning) => {
    const { context } = await pinning("7.2.0");
    const { dagster: _dagster, ...withoutDagster } = context;
    const answer = await runCommand(
      "lineage.get",
      {},
      url === undefined ? withoutDagster : context,
    );
    const graph = Value.Parse(Type.Object({ result: LineageGraph }), answer).result;
    expect(graph.dagsterWarning).toBe(dagsterWarning);
    expect(graph.stagingWarning).toContain("This workspace runs Dipper Connectors 7.2.0");
  });

  it("points at the file when the pin has moved on and the contract hasn't", async () => {
    const { context, contract } = await pinning("8.1.0");
    expect(await runCommand("source.list", {}, context)).toMatchObject({
      ok: false,
      error: {
        code: "not_set_up",
        message: `The contract at ${contract} is from a version of Dipper Connectors before 7.3.0, the oldest Dipper's source and load commands can use. Point DIPPER_CONNECTORS_CONTRACT at the contract.json of the toolkit that toolkit.env pins, as pnpm client:restart does. Queries and apps still work.`,
      },
    });
  });
});

describe("a client whose contract has a layout Dipper doesn't know", () => {
  const NEWER = { ...NO_SOURCES, format: 2 };

  it.each([
    ["source.list", {}],
    ["load.list", {}],
  ])("%s names the format and the fix", async (command, input) => {
    const { context } = await pinning("9.0.0", NEWER);
    expect(await runCommand(command, input, context)).toMatchObject({
      ok: false,
      error: {
        code: "not_set_up",
        message:
          "This version of Dipper Connectors writes contract.json in format 2, and this version of Dipper reads only format 1. Whoever hosts the workspace updates Dipper, or sets TOOLKIT_VERSION in the client repo's toolkit.env to an older toolkit, and restarts. Queries and apps still work.",
      },
    });
  });

  it("query.run still works", async () => {
    const { context } = await pinning("9.0.0", NEWER);
    expect(await runCommand("query.run", { measures: ["orders.count"] }, context)).toMatchObject({
      ok: true,
    });
  });
});
