// A cube's key of several columns (concept/metrics.md#adding-a-cube): a mart with no one column
// that tells its rows apart, over a made-up client repo with a small dbt project and a fake Cube.
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { beforeEach, describe, expect, it } from "bun:test";
import { runSqlOver } from "../derived/run-sql.ts";
import { findCube, readModel } from "../model/model.ts";
import { runCommand } from "../registry.ts";
import { failed } from "./client-repo.ts";
import { cubeAnswers, EVENTS, repoWithMarts } from "../test/cube-repo.ts";
import { fakeCube } from "../test/fake-cube.ts";
import { authorIn, resetCube } from "../test/metric-repo.ts";

const fake = fakeCube(resetCube);
let repoDir: string;

beforeEach(async () => {
  repoDir = await repoWithMarts();
});

const draft = async (cube: unknown) =>
  runCommand("cube.draft", cube, authorIn(fake, "omar@acme.com", repoDir));

describe("cube.draft", () => {
  it("reads a key of one column in a list as that column", async () => {
    expect(await draft({ ...EVENTS, primary_key: ["event_id"] })).toMatchObject({
      ok: true,
      result: { key: { column: "event_id", tested: false } },
    });
  });

  it.each([
    [["event_id", "event_id"], "primary_key names event_id twice."],
    [["event_id", "market"], "fct_events has no column market"],
  ])("refuses the key %j", async (primary_key, why) => {
    const drafted = await draft({ ...EVENTS, primary_key });
    expect(drafted).toHaveProperty("error.message", expect.stringContaining(why));
  });
});

describe("a cube on a key dbt tests together, or on a seed", () => {
  const SEED = `seeds:
  - name: regional_targets
    config: { schema: seeds }
    data_tests:
      - unique_combination: { arguments: { columns: [region, month] } }
    columns:
      - { name: region, data_tests: [not_null] }
      - { name: month, data_tests: [not_null] }
      - { name: target }
`;
  const TARGETS = {
    mart: "regional_targets",
    title: "Regional targets",
    description: "One row per region and month.",
    table: "lake.seeds.regional_targets",
    primary_key: ["region", "month"],
    dimensions: [{ column: "region", title: "Region", type: "string" }],
    metrics: [
      {
        title: "Target",
        description: "The target.",
        type: "sum",
        sql: "target",
        format: "currency",
        better: "higher",
      },
    ],
    groups: ["everyone"],
  };

  it("reads a seed's YAML, and needs no count where dbt tests the columns together", async () => {
    await mkdir(join(repoDir, "transform", "seeds"), { recursive: true });
    await writeFile(join(repoDir, "transform", "seeds", "targets.yml"), SEED);
    expect(await draft(TARGETS)).toMatchObject({
      ok: true,
      result: {
        table: "lake.seeds.regional_targets",
        key: { column: "region, month", tested: true },
      },
    });
    // Without the test on the columns together, Cube counts them first.
    await writeFile(
      join(repoDir, "transform", "seeds", "targets.yml"),
      SEED.replace(/ {4}data_tests:\n.*\n/, ""),
    );
    expect(await draft(TARGETS)).toMatchObject({
      ok: true,
      result: { key: { tested: false } },
    });
  });
});

describe("draft.publish of a cube", () => {
  it("counts the columns together, and refuses them when they repeat or one is empty", async () => {
    const omar = authorIn(fake, "omar@acme.com", repoDir);
    expect(await draft({ ...EVENTS, primary_key: ["happened_at", "event_id"] })).toMatchObject({
      ok: true,
      result: { key: { column: "happened_at, event_id", tested: false } },
    });
    cubeAnswers(fake, "everyone", { "events.dipper_rows": 10, "events.dipper_keys": 9 });
    expect(await runCommand("draft.publish", { kind: "cube", name: "events" }, omar)).toEqual(
      failed(
        "invalid_input",
        "happened_at and event_id together aren't different on every row of fct_events, or one of them is empty on some rows: its 10 rows hold 9 values. Nothing was published. Pick other columns with primary_key.",
      ),
    );
    cubeAnswers(fake, "everyone", { "events.dipper_rows": 10, "events.dipper_keys": 10 });
    cubeAnswers(fake, "everyone", { "events.event_count": 10 });
    expect(await runCommand("draft.publish", { kind: "cube", name: "events" }, omar)).toMatchObject(
      {
        ok: true,
      },
    );
    const { cube, text } = findCube(await readModel(repoDir), "events");
    expect(text).not.toContain("dipper_keys");
    const key = cube.dimensions?.find((dimension) => dimension.primary_key === true);
    expect(key).toMatchObject({ name: "happened_at_event_id", type: "string", public: false });

    // A separator in a value must not make different pairs collapse to the same key.
    if (key?.sql === undefined) {
      throw new Error("The published key has no expression.");
    }
    const { rows } = await runSqlOver({
      tables: [],
      sql: `SELECT count(DISTINCT ${key.sql}) AS keys
            FROM (VALUES ('a|b', 'c'), ('a', 'b|c'), ('a', 'c'), ('a', 'c')) AS events(happened_at, event_id)`,
    });
    expect(rows).toEqual([{ keys: 3 }]);
  });
});
