// What the metric commands' tests share: a made-up client repo with a small Cube model, a fake
// Cube that knows its members, and each person's context with somewhere to keep drafts.
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { Context, Envelope } from "../command.ts";
import type { FakeCube } from "../cube/fake.ts";
import { openDraftStores } from "../commands/draft.ts";
import type { DraftStores } from "../drafts/stores.ts";
import { memoryDrafts } from "../drafts/store.ts";
import { git } from "../repo/git.ts";
import { runCommand } from "../registry.ts";
import { clientRepo, contextIn, copyOfRepo } from "../commands/client-repo.ts";

export const ORDERS = `# Acme's orders.
cubes:
  - name: orders
    sql_table: lake.marts.fct_orders
    joins:
      - name: products
        sql: "{CUBE}.variant_id = {products.variant_id}"
        relationship: many_to_one
    measures:
      - name: count
        title: Orders
        description: >-
          Orders placed, less those
          cancelled since.
        type: count
        meta: { aliases: [order count], better: higher }
      - name: cogs
        title: Cost of goods
        sql: cost
        type: sum
    dimensions:
      - name: email
        sql: customer_email
        type: string
        meta: { pii: true }
    access_policy:
      - group: everyone
        member_level: { includes: "*", excludes: [cogs] }
      - group: finance
        member_level: { includes: "*" }
`;

const PRODUCTS = `cubes:
  - name: products
    sql_table: lake.marts.dim_products
    measures:
      - name: count
        title: Products
        type: count
`;

const VISITS = `cubes:
  - name: visits
    sql_table: lake.marts.fct_visits
    measures:
      - name: sessions
        title: Sessions
        type: count
`;

export const BIG = {
  cube: "orders",
  title: "Big orders",
  description: "Orders worth over $200.",
  type: "count",
  filter: "{CUBE}.order_value > 200",
  format: "number",
  better: "higher",
  aliases: ["large orders"],
};

/** The members the fake Cube starts each test with. */
export function resetCube(fake: FakeCube): void {
  fake.replies.length = 0;
  fake.members.set("everyone", [
    {
      name: "orders.count",
      kind: "measure",
      shortTitle: "Orders",
      meta: { aliases: ["order count"] },
    },
    { name: "products.count", kind: "measure", shortTitle: "Products" },
    // The calendar cube's field a cube's check names, to run the cube's join to it.
    { name: "calendar.is_weekend", kind: "dimension", type: "boolean" },
  ]);
  fake.members.set("finance", [
    { name: "orders.cogs", kind: "measure", shortTitle: "Cost of goods" },
  ]);
}

/** A client repo with the three cube files, committed. */
export async function repoWithModel(): Promise<string> {
  return copyOfRepo("model", buildRepoWithModel);
}

async function buildRepoWithModel(): Promise<string> {
  const repoDir = await clientRepo(true);
  await mkdir(join(repoDir, "model", "cubes"), { recursive: true });
  await writeFile(join(repoDir, "model", "cubes", "orders.yml"), ORDERS);
  await writeFile(join(repoDir, "model", "cubes", "products.yml"), PRODUCTS);
  await writeFile(join(repoDir, "model", "cubes", "visits.yml"), VISITS);
  await git(repoDir, ["add", "."]);
  const who = ["-c", "user.name=Setup", "-c", "user.email=setup@acme.com"];
  await git(repoDir, [...who, "commit", "--quiet", "--message=Add model"]);
  return repoDir;
}

/** Where each repo's Cube drafts go: beside its files, where the stack's Cube would mount it. */
export const draftsOf = (repoDir: string): string => join(repoDir, ".cube-drafts");

/** All authors in a test repo share its versioned drafts. */
const kept = new Map<string, DraftStores>();
export function storesIn(repoDir: string): DraftStores {
  const stores = kept.get(repoDir) ?? openDraftStores(memoryDrafts);
  kept.set(repoDir, stores);
  return stores;
}

/** A person's context in the repo, with somewhere to keep Cube drafts and metric drafts. */
export function authorIn(fake: FakeCube, email: string, repoDir: string): Context {
  return {
    ...contextIn(repoDir, email, fake.cube),
    cubeDrafts: draftsOf(repoDir),
    draftStores: storesIn(repoDir),
  };
}

/** Drafts the metric, then publishes that draft, as the same person. */
export async function publishDrafted(draft: unknown, context: Context): Promise<Envelope> {
  const drafted = await runCommand("metric.draft", draft, context);
  if (!drafted.ok) {
    return drafted;
  }
  const name = /"name":"([^"]+)"/.exec(JSON.stringify(drafted.result))?.[1];
  return runCommand("draft.publish", { kind: "metric", name }, context);
}

export const ordersIn = async (repoDir: string): Promise<string> =>
  readFile(join(repoDir, "model", "cubes", "orders.yml"), "utf8");

/** Cube, once it has loaded the new metric and can run it. */
export function cubeRuns(fake: FakeCube, name: string): void {
  fake.members.get("everyone")?.push({ name, kind: "measure" });
  fake.replies.push({
    annotation: {
      measures: { [name]: { title: name, type: "number" } },
      dimensions: {},
      timeDimensions: {},
    },
    data: [{ [name]: 3 }],
  });
}
