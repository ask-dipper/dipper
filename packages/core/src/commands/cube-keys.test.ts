// A cube's key of several columns (concept/metrics.md#adding-a-cube): a mart with no one column
// that tells its rows apart, over a made-up client repo with a small dbt project and a fake Cube.
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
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
  it("takes several columns as the key of a mart with no one column to tell its rows apart", async () => {
    const drafted = await draft({ ...EVENTS, primary_key: ["happened_at", "event_id"] });
    expect(drafted).toMatchObject({
      ok: true,
      result: { key: { column: "happened_at, event_id", tested: false } },
    });
    // A hidden dimension joins them, each but the last after its length, so no two rows read alike.
    expect(JSON.stringify(drafted)).toContain(
      "- name: happened_at_event_id\\n        sql: CAST(LENGTH(CAST(happened_at AS VARCHAR)) AS VARCHAR) || ':' || CAST(happened_at AS\\n          VARCHAR) || '|' || CAST(event_id AS VARCHAR)\\n        type: string\\n        primary_key: true\\n        public: false",
    );
  });

  it("reads a key of one column in a list as that column", async () => {
    await expect(draft({ ...EVENTS, primary_key: ["event_id"] })).resolves.toMatchObject({
      ok: true,
      result: { key: { column: "event_id", tested: false } },
    });
  });

  it.each([
    [["event_id", "event_id"], "primary_key names event_id twice."],
    [["event_id", "market"], "fct_events has no column market"],
  ])("refuses the key %j", async (primary_key, why) => {
    const drafted = await draft({ ...EVENTS, primary_key });
    expect(drafted.ok).toBe(false);
    expect(JSON.stringify(drafted)).toContain(why);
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
    await expect(draft(TARGETS)).resolves.toMatchObject({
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
    await expect(draft(TARGETS)).resolves.toMatchObject({
      ok: true,
      result: { key: { tested: false } },
    });
  });
});

describe("draft.publish of a cube", () => {
  it("counts the columns together, and refuses them when they repeat or one is empty", async () => {
    const omar = authorIn(fake, "omar@acme.com", repoDir);
    await runCommand("cube.draft", { ...EVENTS, primary_key: ["happened_at", "event_id"] }, omar);
    cubeAnswers(fake, "everyone", { "events.dipper_rows": 10, "events.dipper_keys": 9 });
    await expect(
      runCommand("draft.publish", { kind: "cube", name: "events" }, omar),
    ).resolves.toEqual(
      failed(
        "invalid_input",
        "happened_at and event_id together aren't different on every row of fct_events, or one of them is empty on some rows: its 10 rows hold 9 values. Nothing was published. Pick other columns with primary_key.",
      ),
    );
    cubeAnswers(fake, "everyone", { "events.dipper_rows": 10, "events.dipper_keys": 10 });
    cubeAnswers(fake, "everyone", { "events.event_count": 10 });
    await expect(
      runCommand("draft.publish", { kind: "cube", name: "events" }, omar),
    ).resolves.toMatchObject({
      ok: true,
    });
    const text = await readFile(join(repoDir, "model", "cubes", "events.yml"), "utf8");
    expect(text).toContain("sql: CAST(LENGTH(CAST(happened_at AS VARCHAR)) AS VARCHAR) || ':'");
    expect(text).not.toContain("dipper_keys");
  });
});
