import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { repoWithMarts } from "../test/cube-repo.ts";
import type { DbtDraft } from "./draft.ts";
import { draftFiles } from "./files.ts";

const draftIn = (model: string, folder?: string): DbtDraft => ({
  model,
  ...(folder === undefined ? {} : { folder }),
  description: "One row per returned order line.",
  sql: "select 1 as refund_id",
  columns: [{ name: "refund_id", description: "The refund.", type: "bigint", pii: false }],
});

let repoDir: string;

beforeEach(async () => {
  repoDir = await repoWithMarts();
});

describe("draftFiles", () => {
  it("calls a model a mart by the folders dbt_layers names", async () => {
    await writeFile(
      join(repoDir, "dipper.config.yaml"),
      "dbt_layers:\n  staging: [base]\n  marts: [reporting]\n",
    );
    await expect(
      draftFiles(repoDir, draftIn("fct_returns", "reporting/finance")),
    ).resolves.toMatchObject({ mart: true });
    await expect(draftFiles(repoDir, draftIn("returns_cleaned", "base"))).resolves.toMatchObject({
      mart: false,
    });
  });
});
