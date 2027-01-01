// The first cube in a workspace, which no other cube settles the table of (marts/table.ts).
import { rm } from "node:fs/promises";
import { join } from "node:path";
import { beforeEach, expect, it } from "bun:test";
import type { Context } from "../command.ts";
import { runCommand } from "../registry.ts";
import { git } from "../repo/git.ts";
import { fakeCube } from "../test/fake-cube.ts";
import { commitAll, copyOfRepo, fixtureRepo } from "../test/client-repo.ts";
import { authorIn } from "../test/metric-repo.ts";

const fake = fakeCube();
const PARTS = ["table_catalog", "table_schema", "table_name", "column_name", "data_type"];
const MEMBERS = [...PARTS, "ordinal_position"].map((name) => `dipper_raw_look.${name}`);
const CUBE = {
  mart: "dim_products",
  title: "Catalog",
  description: "One row per variant.",
  primary_key: "shopify_variant_id",
  groups: ["everyone"],
  metrics: [],
  dimensions: [{ column: "product_type", title: "Product type", type: "string" }],
};

async function acmeWithoutCubes(): Promise<string> {
  const repoDir = await fixtureRepo();
  await rm(join(repoDir, "model"), { recursive: true });
  await git(repoDir, ["init", "--quiet"]);
  await git(repoDir, ["config", "--local", "maintenance.auto", "false"]);
  await commitAll(repoDir, "Start");
  return repoDir;
}

let who: Context;

/** The warehouse lists the mart in these schemas, in capitals as Snowflake does. */
function built(...schemas: string[]): void {
  fake.replies.push({
    annotation: {
      measures: {},
      dimensions: Object.fromEntries(
        MEMBERS.map((name) => [name, { type: "string", title: name }]),
      ),
      timeDimensions: {},
    },
    data: schemas.map((schema) => {
      const row = ["SHOP", schema, "DIM_PRODUCTS", "SHOPIFY_VARIANT_ID", "TEXT", 1];
      return Object.fromEntries(
        MEMBERS.map((name, index): [string, unknown] => [name, row[index]]),
      );
    }),
  });
}

beforeEach(async () => {
  who = authorIn(fake, "omar@acme.com", await copyOfRepo("acme-without-cubes", acmeWithoutCubes));
  fake.replies.length = 0;
  fake.draftMembers.set(
    "everyone",
    MEMBERS.map((name) => ({ name, kind: "dimension" as const })),
  );
});

it("reads the table the warehouse has the mart in, past a check's scratch build", async () => {
  built("DEVELOPMENT_MARTS", "DIPPER_CHECK_7_MARTS");
  expect(await runCommand("cube.draft", CUBE, who)).toHaveProperty(
    "result.definition",
    expect.stringContaining("SHOP.DEVELOPMENT_MARTS.dim_products"),
  );
});

it("asks for the table when the warehouse has two, or none", async () => {
  built("DEVELOPMENT_MARTS", "OLD_MARTS");
  const two = await runCommand("cube.draft", CUBE, who);
  expect(two.ok ? "" : two.error.message).toContain("SHOP.DEVELOPMENT_MARTS or SHOP.OLD_MARTS");
  built();
  const none = await runCommand("cube.draft", CUBE, who);
  expect(none.ok ? "" : none.error.message).toContain("database.schema.dim_products");
});

it("takes the table as the warehouse spells it", async () => {
  const table = "SHOP.DEVELOPMENT_MARTS.DIM_PRODUCTS";
  expect(await runCommand("cube.draft", { ...CUBE, table }, who)).toHaveProperty(
    "result.definition",
    expect.stringContaining("SHOP.DEVELOPMENT_MARTS.dim_products"),
  );
});
