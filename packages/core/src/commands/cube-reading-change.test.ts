// cube.change of what a published cube reads: its key, and the dbt mart and table behind it, over a
// made-up client repo with a small dbt project and a fake Cube.
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { runCommand } from "../registry.ts";
import { failed } from "./client-repo.ts";
import { cubeAnswers, REFUNDS, repoWithMarts } from "../test/cube-repo.ts";
import { fakeCube } from "../test/fake-cube.ts";
import { authorIn, resetCube } from "../test/metric-repo.ts";

const fake = fakeCube(resetCube);
const NUMBERS = { "refunds.refund_count": 12, "refunds.refunded_amount": 340.5 };

/** A repo with the refunds cube published, and Omar's context. */
async function published() {
  const repoDir = await repoWithMarts();
  const omar = authorIn(fake, "omar@acme.com", repoDir);
  await runCommand("cube.draft", REFUNDS, omar);
  cubeAnswers(fake, "finance", NUMBERS);
  await runCommand("draft.publish", { kind: "cube", name: "refunds" }, omar);
  fake.queries.length = 0;
  const file = async () => readFile(join(repoDir, "model", "cubes", "refunds.yml"), "utf8");
  return { omar, file };
}

describe("cube.change of a cube's key", () => {
  it("makes columns dbt doesn't test the key once Cube has counted them", async () => {
    const { omar, file } = await published();
    cubeAnswers(fake, "finance", { "refunds.dipper_rows": 10, "refunds.dipper_keys": 10 });
    cubeAnswers(fake, "finance", NUMBERS);
    await expect(
      runCommand("cube.change", { cube: "refunds", primary_key: ["order_id", "reason"] }, omar),
    ).resolves.toMatchObject({ ok: true });
    const text = await file();
    // The old key is a hidden dimension still, and a new hidden one reads the columns together.
    expect(text).toContain(
      "- name: refund_id\n        sql: refund_id\n        type: number\n        public: false",
    );
    expect(text).toContain("- name: order_id_reason\n");
    expect(text.match(/primary_key: true/g)).toHaveLength(1);
    expect(text).not.toContain("dipper_keys");
  });

  it("refuses columns that repeat, and writes nothing", async () => {
    const { omar, file } = await published();
    const before = await file();
    cubeAnswers(fake, "finance", { "refunds.dipper_rows": 10, "refunds.dipper_keys": 7 });
    await expect(
      runCommand("cube.change", { cube: "refunds", primary_key: "reason" }, omar),
    ).resolves.toEqual(
      failed(
        "conflict",
        "reason isn't different on every row, or is empty on some: its 10 rows hold 7 values. Nothing was changed. Pick another key with primary_key.",
      ),
    );
    await expect(file()).resolves.toBe(before);
  });

  it("refuses the key it has, and a column the mart lacks", async () => {
    const { omar } = await published();
    await expect(
      runCommand("cube.change", { cube: "refunds", primary_key: "refund_id" }, omar),
    ).resolves.toEqual(failed("invalid_input", "refund_id is already the key of refunds."));
    const odd = await runCommand("cube.change", { cube: "refunds", primary_key: "nope" }, omar);
    expect(JSON.stringify(odd)).toContain("fct_refunds has no column nope");
  });
});

describe("cube.change of a cube's mart", () => {
  it("refuses a mart without a column the cube reads", async () => {
    const { omar } = await published();
    const moved = await runCommand("cube.change", { cube: "refunds", mart: "fct_events" }, omar);
    expect(JSON.stringify(moved)).toContain("fct_events has no column amount");
  });

  it("points the cube at another table of its mart once Cube has run every metric", async () => {
    const { omar, file } = await published();
    cubeAnswers(fake, "finance", NUMBERS);
    await expect(
      runCommand("cube.change", { cube: "refunds", table: "lake.finance.fct_refunds" }, omar),
    ).resolves.toMatchObject({ ok: true });
    await expect(file()).resolves.toContain("sql_table: lake.finance.fct_refunds");
    expect(fake.queries).toMatchObject([
      { measures: ["refunds.refund_count", "refunds.refunded_amount"], limit: 1 },
    ]);
  });
});
