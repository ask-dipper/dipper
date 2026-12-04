import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { removeSummary } from "./approvals.ts";
import { repoWithMarts } from "../test/cube-repo.ts";
import { queryWarehouse } from "../warehouse/query.ts";
import { contextIn } from "./client-repo.ts";

vi.mock(import("../warehouse/query.ts"), async (original) => ({
  ...(await original()),
  queryWarehouse: vi.fn<typeof queryWarehouse>(),
}));

const CUBE = { apiUrl: "http://127.0.0.1:1", secret: "test" };
const REMOVE = { snapshot: "dim_items_history" };

let repoDir: string;

beforeEach(async () => {
  repoDir = await repoWithMarts();
  // fct_orders's cube reads lake.marts.fct_orders, and dbt builds it in the marts schema.
  await mkdir(join(repoDir, "transform", "models", "marts"), { recursive: true });
  await writeFile(
    join(repoDir, "transform", "dbt_project.yml"),
    "name: acme\nmodels:\n  acme:\n    marts:\n      +schema: marts\n",
  );
  await writeFile(join(repoDir, "transform", "models", "marts", "fct_orders.sql"), "select 1\n");
});

describe("what removing a dbt snapshot deletes", () => {
  it("names when its history starts and how many rows it holds, from its own schema", async () => {
    vi.mocked(queryWarehouse).mockResolvedValue({
      rows: [{ since: "2025-03-01", rows: 1204 }],
      truncated: false,
    });
    const said = await removeSummary(
      contextIn(repoDir, "omar@acme.com", CUBE),
      "dbt.snapshot.remove",
      REMOVE,
    );
    expect(said).toBe(
      "Removing dim_items_history deletes its history, which exists nowhere else. It holds 1,204 rows, recorded since 2025-03-01.",
    );
    expect(vi.mocked(queryWarehouse).mock.calls[0]?.[1]).toContain(
      "lake.snapshots.dim_items_history",
    );
  });

  it("says when it holds no rows yet", async () => {
    vi.mocked(queryWarehouse).mockResolvedValue({
      rows: [{ since: null, rows: 0 }],
      truncated: false,
    });
    await expect(
      removeSummary(contextIn(repoDir, "omar@acme.com", CUBE), "dbt.snapshot.remove", REMOVE),
    ).resolves.toContain("It holds no rows yet.");
  });

  it("says nothing for a remove whose question doesn't", async () => {
    await expect(
      removeSummary(contextIn(repoDir, "omar@acme.com", CUBE), "dbt.remove", { model: "x" }),
    ).resolves.toBeUndefined();
  });
});
