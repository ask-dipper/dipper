// The coverage cube Dipper adds beside a cube that names its sources, for a client whose loads run
// in Pipelines (concept/data-stack.md#freshness), over a made-up client repo and a fake Cube.
import { existsSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { Context } from "../command.ts";
import { COVERAGE_FILE, coverageCubeText } from "../cubes/coverage-file.ts";
import { cubesIn } from "../model/model.ts";
import { git } from "../repo/git.ts";
import { runCommand } from "../registry.ts";
import { cubeAnswers, REFUNDS, repoWithMarts } from "../test/cube-repo.ts";
import { fakeCube } from "../test/fake-cube.ts";
import { authorIn, cubeRuns, resetCube } from "../test/metric-repo.ts";
import { logOf } from "./client-repo.ts";

const fake = fakeCube(resetCube);

const NUMBERS = { "refunds.refund_count": 12, "refunds.refunded_amount": 340.5 };

/** A client repo whose loads run in Pipelines: it has a client.yaml. */
async function pipelinesRepo(): Promise<string> {
  const repoDir = await repoWithMarts();
  await writeFile(join(repoDir, "client.yaml"), "version: 1\nclient: acme\nsources: {}\n");
  await git(repoDir, ["add", "."]);
  const setup = ["-c", "user.name=Setup", "-c", "user.email=setup@acme.com"];
  await git(repoDir, [...setup, "commit", "--quiet", "--message=Add client.yaml"]);
  return repoDir;
}

const coverageIn = async (repoDir: string): Promise<string> =>
  readFile(join(repoDir, COVERAGE_FILE), "utf8");

async function publishRefunds(who: Context, draft: object = REFUNDS): Promise<void> {
  await runCommand("cube.draft", draft, who);
  cubeAnswers(fake, "finance", NUMBERS);
  expect(
    await runCommand("draft.publish", { kind: "cube", name: "refunds", version: 1 }, who),
  ).toMatchObject({
    ok: true,
  });
}

describe("the coverage cube's file", () => {
  it("reads Pipelines' relation as a cube only Dipper's group sees", () => {
    const [{ cube } = { cube: undefined }] = cubesIn(COVERAGE_FILE, coverageCubeText());
    expect(cube).toMatchObject({
      name: "coverage",
      sql_table: "pipelines.coverage",
      dimensions: [
        { name: "source", primary_key: true },
        {
          name: "complete_until",
          sql: "strftime(timezone('UTC', complete_until), '%Y-%m-%dT%H:%M:%SZ')",
        },
      ],
      access_policy: [{ group: "dipper" }],
    });
  });

  it("writes the time in Snowflake's SQL, from the database the cube's table names", () => {
    const text = coverageCubeText({
      warehouse: "snowflake",
      table: "DIPPER_SAMPLE_SHOP.DEVELOPMENT_MARTS.fct_orders",
    });
    expect(cubesIn(COVERAGE_FILE, text)[0]?.cube).toMatchObject({
      sql_table: "DIPPER_SAMPLE_SHOP.pipelines.coverage",
      dimensions: [
        {},
        {
          sql: `to_char(convert_timezone('UTC', complete_until), 'YYYY-MM-DD"T"HH24:MI:SS"Z"')`,
        },
      ],
    });
  });

  it("names no database when the cube's table names none", () => {
    expect(coverageCubeText({ table: "marts.fct_orders" })).toContain(
      "sql_table: pipelines.coverage\n",
    );
  });
});

describe("draft.publish of a cube", () => {
  it("adds the coverage cube in the same commit, for a client whose loads run in Pipelines", async () => {
    const repoDir = await pipelinesRepo();
    await publishRefunds(authorIn(fake, "omar@acme.com", repoDir));
    await expect(coverageIn(repoDir)).resolves.toBe(
      coverageCubeText({ table: "lake.marts.fct_refunds" }),
    );
    expect((await logOf(repoDir))[0]).toBe(
      'omar@acme.com: Add cube "Refunds", with the coverage cube, with the calendar cube',
    );
    await expect(git(repoDir, ["status", "--porcelain"])).resolves.toBe("");
  });

  it("adds none for a cube that names no sources", async () => {
    const repoDir = await pipelinesRepo();
    const { sources: _sources, ...unsourced } = REFUNDS;
    await publishRefunds(authorIn(fake, "omar@acme.com", repoDir), unsourced);
    expect(existsSync(join(repoDir, COVERAGE_FILE))).toBe(false);
    expect((await logOf(repoDir))[0]).toBe(
      'omar@acme.com: Add cube "Refunds", with the calendar cube',
    );
  });

  it("adds none for a client with no client.yaml, whose loads don't run in Pipelines", async () => {
    const repoDir = await repoWithMarts();
    await publishRefunds(authorIn(fake, "omar@acme.com", repoDir));
    expect(existsSync(join(repoDir, COVERAGE_FILE))).toBe(false);
  });

  it("leaves a coverage cube the model has as it is", async () => {
    const repoDir = await pipelinesRepo();
    const own = coverageCubeText().replace("pipelines.coverage", "lake.own.coverage");
    await writeFile(join(repoDir, "model", "cubes", "freshness.yml"), own);
    await publishRefunds(authorIn(fake, "omar@acme.com", repoDir));
    expect(existsSync(join(repoDir, COVERAGE_FILE))).toBe(false);
  });
});

describe("cube.change", () => {
  it("adds the coverage cube when it names a cube's sources, for a client that has cubes already", async () => {
    const repoDir = await pipelinesRepo();
    const who = authorIn(fake, "omar@acme.com", repoDir);
    cubeRuns(fake, "orders.count");
    await expect(
      runCommand("cube.change", { cube: "orders", sources: ["shopify.orders"] }, who),
    ).resolves.toMatchObject({ ok: true, result: { sources: ["shopify.orders"] } });
    await expect(coverageIn(repoDir)).resolves.toContain("sql_table: lake.pipelines.coverage\n");
    expect((await logOf(repoDir))[0]).toBe(
      'omar@acme.com: Change cube "orders", with the coverage cube',
    );
  });

  it("adds it for a cube whose sources are named already", async () => {
    const repoDir = await pipelinesRepo();
    const who = authorIn(fake, "omar@acme.com", repoDir);
    const change = { cube: "orders", sources: ["shopify.orders"] };
    cubeRuns(fake, "orders.count");
    await runCommand("cube.change", change, who);
    await git(repoDir, ["rm", "--quiet", COVERAGE_FILE]);
    const setup = ["-c", "user.name=Setup", "-c", "user.email=setup@acme.com"];
    await git(repoDir, [...setup, "commit", "--quiet", "--message=Take coverage out"]);
    cubeRuns(fake, "orders.count");
    await expect(runCommand("cube.change", change, who)).resolves.toMatchObject({ ok: true });
    expect(existsSync(join(repoDir, COVERAGE_FILE))).toBe(true);
  });
});
