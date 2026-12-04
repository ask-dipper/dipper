// metric.draft and draft.publish of a metric over made-up client repos and a fake Cube.
import { readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { Envelope } from "../command.ts";
import { git } from "../repo/git.ts";
import { runCommand } from "../registry.ts";
import { failed, fixtureRepo, logOf, supportContext } from "./client-repo.ts";
import {
  authorIn,
  BIG,
  cubeRuns as cubeRunsIn,
  draftsOf,
  ORDERS,
  ordersIn,
  publishDrafted,
  repoWithModel,
  resetCube,
} from "../test/metric-repo.ts";
import { fakeCube } from "../test/fake-cube.ts";

const fake = fakeCube(resetCube);

const as = (email: string, repoDir: string) => authorIn(fake, email, repoDir);
const cubeRuns = (name: string) => {
  cubeRunsIn(fake, name);
};

/** Two terms: one that goes by an alias of the metric below, and one that doesn't. */
const TERMS = `# Acme's words with no data yet.
wholesale_account:
  title: Wholesale account
  aliases: [stockist]
  description: A store that buys from Acme at wholesale prices.

# Orders people talk about.
whale_order:
  title: Whale order
  aliases: [large orders, whale]
  description: An unusually large order.
`;

/** Writes terms.yml and commits it, as a client repo holds it. */
async function commitTerms(repoDir: string, text: string): Promise<void> {
  await writeFile(join(repoDir, "terms.yml"), text);
  await git(repoDir, ["add", "terms.yml"]);
  const who = ["-c", "user.name=Setup", "-c", "user.email=setup@acme.com"];
  await git(repoDir, [...who, "commit", "--quiet", "--message=Add terms"]);
}

const BIG_YAML = `      - name: big_orders
        title: Big orders
        description: Orders worth over $200.
        type: count
        filters:
          - sql: "{CUBE}.order_value > 200"
        meta:
          aliases: [large orders]
          better: higher
          made_in_dipper: true
`;

describe("metric.draft", () => {
  it("returns the metric as it would be written, and writes nothing", async () => {
    const repoDir = await repoWithModel();
    const drafted = await runCommand("metric.draft", BIG, as("omar@acme.com", repoDir));
    expect(drafted).toEqual({
      ok: true,
      result: {
        name: "orders.big_orders",
        file: "model/cubes/orders.yml",
        definition: BIG_YAML.replace(/^ {6}- /, "").replace(/\n {8}/g, "\n"),
        visibleTo: ["everyone"],
        warnings: [],
        retires: [],
        changes: false,
        uses: [],
        version: 1,
      },
    });
    await expect(ordersIn(repoDir)).resolves.toBe(ORDERS);
  });

  it("writes the metric a copy holds, and refuses one the model lacks", async () => {
    const repoDir = await repoWithModel();
    const copy = { ...BIG, unlisted: true, copy_of: "products.count" };
    const drafted = await runCommand("metric.draft", copy, as("omar@acme.com", repoDir));
    expect(drafted).toMatchObject({ ok: true });
    expect(JSON.stringify(drafted)).toContain("copy_of: products.count");
    for (const copy_of of ["orders.big_orders", "products.nothing", "nowhere.count"]) {
      await expect(
        runCommand("metric.draft", { ...copy, copy_of }, as("omar@acme.com", repoDir)),
      ).resolves.toMatchObject({ ok: false, error: { code: "invalid_input" } });
    }
  });

  it("is for developers and the support account", async () => {
    const repoDir = await repoWithModel();
    await expect(runCommand("metric.draft", BIG, as("li@acme.com", repoDir))).resolves.toEqual(
      failed(
        "forbidden",
        "metric.draft needs the developer role or higher, or Dipper's support account.",
      ),
    );
    // An admin without the developer role doesn't build.
    await expect(
      runCommand("metric.draft", BIG, as("nia@acme.com", repoDir)),
    ).resolves.toMatchObject({ ok: false, error: { code: "forbidden" } });
    const support = { ...supportContext(repoDir, fake.cube).person, role: "viewer" as const };
    const drafted = await runCommand("metric.draft", BIG, {
      ...as("omar@acme.com", repoDir),
      person: support,
    });
    expect(drafted.ok).toBe(true);
  });

  it("shows a metric only to the groups that see what it is built from", async () => {
    const repoDir = await repoWithModel();
    const margin = { ...BIG, title: "Unit cost", type: "avg", sql: "cost", filter: undefined };
    const drafted = await runCommand(
      "metric.draft",
      stripped(margin),
      as("omar@acme.com", repoDir),
    );
    expect(drafted).toMatchObject({ ok: true, result: { visibleTo: ["finance"] } });
    const ratio = { ...BIG, title: "Cost per order", type: "number", sql: "{cogs} / {count}" };
    await expect(
      runCommand(
        "metric.draft",
        stripped({ ...ratio, filter: undefined }),
        as("omar@acme.com", repoDir),
      ),
    ).resolves.toMatchObject({ ok: true, result: { visibleTo: ["finance"] } });
  });

  it("reads a column's name in any case, and a member that names its cube", async () => {
    const repoDir = await repoWithModel();
    const file = join(repoDir, "model", "cubes", "orders.yml");
    await writeFile(file, ORDERS.replace("sql: cost\n", 'sql: "{orders}.cost"\n'));
    const omar = as("omar@acme.com", repoDir);
    const cost = stripped({ ...BIG, type: "sum", sql: "COST", filter: undefined });
    await expect(runCommand("metric.draft", cost, omar)).resolves.toMatchObject({
      ok: true,
      result: { visibleTo: ["finance"] },
    });
  });

  it("refuses a cube that extends another", async () => {
    const repoDir = await repoWithModel();
    await writeFile(
      join(repoDir, "model", "cubes", "wholesale.yml"),
      "cubes:\n  - name: wholesale\n    extends: orders\n",
    );
    const drafted = await runCommand(
      "metric.draft",
      { ...BIG, cube: "wholesale" },
      as("omar@acme.com", repoDir),
    );
    expect(drafted.ok ? "" : drafted.error.message).toContain("extends another cube");
  });

  it("narrows who sees it, and refuses to widen", async () => {
    const repoDir = await repoWithModel();
    const omar = as("omar@acme.com", repoDir);
    await expect(
      runCommand("metric.draft", { ...BIG, groups: ["marketing"] }, omar),
    ).resolves.toMatchObject({ ok: true, result: { visibleTo: ["marketing"] } });
    const cost = stripped({
      ...BIG,
      type: "sum",
      sql: "cost",
      filter: undefined,
      groups: ["marketing"],
    });
    await expect(runCommand("metric.draft", cost, omar)).resolves.toEqual(
      failed(
        "forbidden",
        "marketing can't see everything this metric is built from, so the metric can't be shown to it. The groups that can: finance.",
      ),
    );
  });

  it.each([
    [
      { sql: "(SELECT MAX(email) FROM lake.staging.customers)", type: "max" },
      "can't hold a subquery",
    ],
    [{ sql: "customer_email", type: "count_distinct" }, "customer_email holds customer details"],
    [
      { sql: "{visits.sessions} / {count}", type: "number", filter: undefined },
      "which orders doesn't join",
    ],
    [
      { sql: "{products.price}", type: "number", filter: undefined },
      "products has no metric or dimension named price",
    ],
    [{ sql: "{count} * 2", type: "sum" }, "orders.count is a metric"],
    [{ type: "sum" }, "A metric of type sum needs sql."],
    [
      { sql: "MAX({email})", type: "number", filter: undefined },
      "orders.email holds customer details",
    ],
    [{ sql: "CUSTOMER_EMAIL", type: "max" }, "CUSTOMER_EMAIL holds customer details"],
    [{ sql: "cost --", type: "sum" }, "can't hold a comment"],
    [{ name: "email" }, "orders already has a metric, dimension, or segment named email"],
    [{ title: "orders" }, 'orders.count is already titled "Orders"'],
    [{ cube: "returns" }, "No file in model/cubes defines a cube named returns"],
    [{ groups: ["sales"] }, "access.yaml has no group sales."],
  ])("refuses %j", async (change, why) => {
    const repoDir = await repoWithModel();
    const drafted = await runCommand(
      "metric.draft",
      stripped({ ...BIG, ...change }),
      as("omar@acme.com", repoDir),
    );
    expect(drafted.ok ? "" : drafted.error.message).toContain(why);
  });

  it("warns about a name another metric or a term has", async () => {
    const repoDir = await repoWithModel();
    await writeFile(
      join(repoDir, "terms.yml"),
      "big_order:\n  title: Big order\n  description: An order over $200.\n",
    );
    const drafted = await runCommand(
      "metric.draft",
      { ...BIG, aliases: ["order count"] },
      as("omar@acme.com", repoDir),
    );
    expect(warningsOf(drafted)).toEqual([
      '"order count" also names orders.count, so the agent will ask which one a question means.',
      'Publishing removes the term "Big order" (big_order), which this metric replaces.',
    ]);
    expect(drafted).toMatchObject({
      ok: true,
      result: { retires: [{ id: "big_order", title: "Big order" }] },
    });
  });

  it("says which of a replaced term's words the metric doesn't go by", async () => {
    const repoDir = await repoWithModel();
    await writeFile(join(repoDir, "terms.yml"), TERMS);
    const drafted = await runCommand("metric.draft", BIG, as("omar@acme.com", repoDir));
    expect(warningsOf(drafted)).toEqual([
      'Publishing removes the term "Whale order" (whale_order), which this metric replaces. The metric doesn\'t go by "Whale order", "whale": add them as aliases to keep them.',
    ]);
  });
});

describe("metric.draft on Acme's model", () => {
  it("reads the fixture's cube files", async () => {
    const repoDir = await fixtureRepo();
    const omar = as("omar@acme.com", repoDir);
    await expect(runCommand("metric.draft", BIG, omar)).resolves.toMatchObject({
      ok: true,
      result: { file: "model/cubes/orders.yml", visibleTo: ["everyone"] },
    });
    const costly = { ...BIG, cube: "margins", title: "Costly sales", filter: "cost > 100" };
    await expect(runCommand("metric.draft", costly, omar)).resolves.toMatchObject({
      ok: true,
      result: { file: "model/cubes/margins.yml", visibleTo: ["finance"] },
    });
  });
});

describe("draft.publish of a metric", () => {
  it("adds the metric to the cube's file, leaves other lines alone, and commits as the person", async () => {
    const repoDir = await repoWithModel();
    cubeRuns("orders.big_orders");
    await expect(publishDrafted(BIG, as("omar@acme.com", repoDir))).resolves.toEqual({
      ok: true,
      result: {
        name: "orders.big_orders",
        file: "model/cubes/orders.yml",
        visibleTo: ["everyone"],
        warnings: [],
        retires: [],
        changes: false,
        uses: [],
      },
    });
    await expect(ordersIn(repoDir)).resolves.toBe(
      ORDERS.replace("    dimensions:\n", `${BIG_YAML}    dimensions:\n`),
    );
    await expect(logOf(repoDir)).resolves.toEqual([
      'omar@acme.com: Add metric "Big orders"',
      "setup@acme.com: Add model",
      "setup@acme.com: Start",
    ]);
    expect(fake.queries).toContainEqual(
      expect.objectContaining({ measures: ["orders.big_orders"], limit: 1 }),
    );
  });

  it("writes the access policy that hides it from the groups that can't see its parts", async () => {
    const repoDir = await repoWithModel();
    fake.members.get("finance")?.push({ name: "orders.unit_cost", kind: "measure" });
    fake.replies.push({
      annotation: { measures: {}, dimensions: {}, timeDimensions: {} },
      data: [],
    });
    const cost = stripped({
      ...BIG,
      title: "Unit cost",
      type: "avg",
      sql: "cost",
      filter: undefined,
    });
    const published = await publishDrafted(cost, as("omar@acme.com", repoDir));
    expect(published).toMatchObject({ ok: true, result: { visibleTo: ["finance"] } });
    expect(await ordersIn(repoDir)).toContain(
      '      - group: everyone\n        member_level: { includes: "*", excludes: [cogs, unit_cost] }\n      - group: finance\n        member_level: { includes: "*" }\n',
    );
  });

  it("saves nothing when Cube can't run the metric", async () => {
    const repoDir = await repoWithModel();
    await expect(publishDrafted(BIG, as("omar@acme.com", repoDir))).resolves.toEqual(
      failed(
        "invalid_input",
        "Cube couldn't run orders.big_orders, so nothing was published. orders.big_orders isn't in the Cube model.",
      ),
    );
    await expect(ordersIn(repoDir)).resolves.toBe(ORDERS);
    await expect(logOf(repoDir)).resolves.toHaveLength(2);
  });

  it("runs the metric in a Cube draft, and leaves no draft behind", async () => {
    const repoDir = await repoWithModel();
    cubeRuns("orders.big_orders");
    await publishDrafted(BIG, as("omar@acme.com", repoDir));
    await expect(readdir(draftsOf(repoDir))).resolves.toEqual([]);
  });

  it("says so where there is nowhere to keep a draft for Cube", async () => {
    const repoDir = await repoWithModel();
    const { cubeDrafts: _none, ...context } = as("omar@acme.com", repoDir);
    const published = await publishDrafted(BIG, context);
    expect(published).toMatchObject({ ok: false, error: { code: "not_set_up" } });
    await expect(ordersIn(repoDir)).resolves.toBe(ORDERS);
  });

  it("removes the term the metric replaces, in the same commit, and leaves the other terms", async () => {
    const repoDir = await repoWithModel();
    await commitTerms(repoDir, TERMS);
    cubeRuns("orders.big_orders");
    const published = await publishDrafted(BIG, as("omar@acme.com", repoDir));
    expect(published).toMatchObject({
      ok: true,
      result: { retires: [{ id: "whale_order", title: "Whale order" }] },
    });
    await expect(readFile(join(repoDir, "terms.yml"), "utf8")).resolves.toBe(
      `${TERMS.slice(0, TERMS.indexOf("# Orders people")).trimEnd()}\n`,
    );
    await expect(ordersIn(repoDir)).resolves.toContain("big_orders");
    const [latest] = await logOf(repoDir);
    expect(latest).toBe(
      'omar@acme.com: Add metric "Big orders", in place of the term "Whale order"',
    );
    // One commit holds both files.
    const changed = await git(repoDir, ["show", "--name-only", "--format=", "HEAD"]);
    expect(changed.trim().split("\n").toSorted()).toEqual(["model/cubes/orders.yml", "terms.yml"]);
  });

  it("removes terms.yml when the metric replaces its only term", async () => {
    const repoDir = await repoWithModel();
    await commitTerms(
      repoDir,
      "big_order:\n  title: Big order\n  description: An order over $200.\n",
    );
    cubeRuns("orders.big_orders");
    const published = await publishDrafted(BIG, as("omar@acme.com", repoDir));
    expect(published.ok).toBe(true);
    await expect(readFile(join(repoDir, "terms.yml"), "utf8")).rejects.toThrow("ENOENT");
    await expect(git(repoDir, ["status", "--porcelain"])).resolves.toBe("");
  });

  it("leaves the term when Cube can't run the metric", async () => {
    const repoDir = await repoWithModel();
    await writeFile(join(repoDir, "terms.yml"), TERMS);
    await publishDrafted(BIG, as("omar@acme.com", repoDir));
    await expect(readFile(join(repoDir, "terms.yml"), "utf8")).resolves.toBe(TERMS);
  });
});

/** The warnings of a draft that passed. */
function warningsOf(envelope: Envelope): unknown {
  const result = envelope.ok ? envelope.result : undefined;
  return typeof result === "object" && result !== null && "warnings" in result
    ? result.warnings
    : undefined;
}

/** The draft without the keys set to undefined, which the input check would refuse. */
function stripped(draft: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(draft).filter(([, value]) => value !== undefined));
}
