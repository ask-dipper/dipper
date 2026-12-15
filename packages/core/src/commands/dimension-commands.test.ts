// dimension.draft, draft.publish of a dimension, and a dimension's stored draft, over
// made-up client repos with a dbt project and a fake Cube.
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "bun:test";
import Type from "typebox";
import { Value } from "typebox/value";
import type { Context, Envelope } from "../command.ts";
import { runCommand } from "../registry.ts";
import { failed, logOf } from "./client-repo.ts";
import { repoWithMarts } from "../test/cube-repo.ts";
import { fakeCube } from "../test/fake-cube.ts";
import { authorIn, ORDERS, ordersIn, resetCube } from "../test/metric-repo.ts";

const ORDERED = { cube: "orders", column: "ordered_at", title: "Ordered at", type: "time" };

const ORDERED_YAML = `      - name: ordered_at
        title: Ordered at
        sql: ordered_at
        type: time
        meta:
          made_in_dipper: true
`;

/** A hand-written cube on the sales days mart whose date reads the bare column. */
const SALES_DAYS_YAML = `cubes:
  - name: sales_days
    sql_table: lake.marts.rpt_sales_days
    measures:
      - name: revenue
        sql: revenue
        type: sum
    dimensions:
      - name: market
        sql: market
        type: string
`;

const fake = fakeCube(resetCube);

const as = (email: string, repoDir: string): Context => authorIn(fake, email, repoDir);

const DIMENSION = { dimension: "orders.ordered_at" };

/** Cube, once it has loaded the dimension and can run it. */
function cubeRuns(name: string): void {
  fake.members.get("everyone")?.push({ name, kind: "dimension", type: "string" });
  fake.replies.push({
    annotation: {
      measures: {},
      dimensions: { [name]: { title: name, type: "string" } },
      timeDimensions: {},
    },
    data: [{ [name]: "2026-01-01" }],
  });
}

const text = (envelope: Envelope): string =>
  envelope.ok ? JSON.stringify(envelope.result) : envelope.error.message;

/** Drafts the dimension, then publishes that draft, as the same person. */
async function publishDrafted(draft: object, context: Context): Promise<Envelope> {
  const drafted = await runCommand("dimension.draft", draft, context);
  if (!drafted.ok) {
    return drafted;
  }
  const { name } = Value.Parse(Type.Object({ name: Type.String() }), drafted.result);
  cubeRuns(name);
  return runCommand("draft.publish", { kind: "dimension", name }, context);
}

describe("dimension.draft", () => {
  it("saves the draft and returns the dimension as it would be written, and writes nothing", async () => {
    const repoDir = await repoWithMarts();
    const omar = as("omar@acme.com", repoDir);
    expect(await runCommand("dimension.draft", ORDERED, omar)).toEqual({
      ok: true,
      result: {
        name: "orders.ordered_at",
        file: "model/cubes/orders.yml",
        definition: ORDERED_YAML.replace(/^ {6}- /, "").replace(/\n {8}/g, "\n"),
        visibleTo: ["everyone"],
        warnings: [],
        retires: [],
        changes: false,
        uses: [],
        version: 1,
      },
    });
    expect(await ordersIn(repoDir)).toBe(ORDERS);
    expect(await runCommand("draft.list", { kind: "dimension" }, omar)).toMatchObject({
      ok: true,
      result: [{ name: "orders.ordered_at", title: "Ordered at", version: 1 }],
    });
  });

  it("reads a date column as the day's start in the client's time zone, so no day moves", async () => {
    const repoDir = await repoWithMarts();
    await writeFile(join(repoDir, "model", "cubes", "sales_days.yml"), SALES_DAYS_YAML);
    const day = {
      cube: "sales_days",
      column: "calendar_date",
      title: "Calendar date",
      type: "time",
    };
    const drafted = await runCommand("dimension.draft", day, as("omar@acme.com", repoDir));
    expect(drafted.ok).toBe(true);
    expect(text(drafted)).toContain(
      String.raw`sql: timezone('America/New_York', calendar_date::TIMESTAMP)\ntype: time`,
    );
  });

  it("is for developers and the support account", async () => {
    const repoDir = await repoWithMarts();
    expect(await runCommand("dimension.draft", ORDERED, as("li@acme.com", repoDir))).toEqual(
      failed(
        "forbidden",
        "dimension.draft needs the developer role or higher, or Dipper's support account.",
      ),
    );
    // An admin without the developer role doesn't build.
    expect((await runCommand("dimension.draft", ORDERED, as("nia@acme.com", repoDir))).ok).toBe(
      false,
    );
  });

  it("flags a column as personal data when another member of the cube that reads it is", async () => {
    const repoDir = await repoWithMarts();
    const contact = { cube: "orders", column: "customer_email", title: "Contact", name: "contact" };
    const drafted = await runCommand(
      "dimension.draft",
      { ...contact, type: "string" },
      as("omar@acme.com", repoDir),
    );
    expect(text(drafted)).toContain("pii: true");
  });

  it.each([
    [{ column: "shipping_city" }, "fct_orders has no column shipping_city"],
    [{ name: "count" }, "orders already has a metric, dimension, or segment named count"],
    [{ cube: "returns" }, "No file in model/cubes defines a cube named returns"],
    [{ cube: "products" }, "describes no columns of dim_products"],
    [{ groups: ["nobody"] }, "access.yaml has no group nobody"],
  ])("refuses %j", async (change, why) => {
    const repoDir = await repoWithMarts();
    const omar = as("omar@acme.com", repoDir);
    const drafted = await runCommand("dimension.draft", { ...ORDERED, ...change }, omar);
    expect(drafted.ok).toBe(false);
    expect(text(drafted)).toContain(why);
    expect(await runCommand("draft.list", { kind: "dimension" }, omar)).toEqual({
      ok: true,
      result: [],
    });
  });
});

describe("draft.publish of a dimension", () => {
  it("adds the dimension to the cube's file, has Cube run it first, and commits as the person", async () => {
    const repoDir = await repoWithMarts();
    const omar = as("omar@acme.com", repoDir);
    expect(await publishDrafted(ORDERED, omar)).toMatchObject({
      ok: true,
      result: { name: "orders.ordered_at", visibleTo: ["everyone"], changes: false },
    });
    expect(fake.queries).toContainEqual(
      expect.objectContaining({ dimensions: ["orders.ordered_at"], limit: 1 }),
    );
    const after = await ordersIn(repoDir);
    expect(after).toContain(`        meta: { pii: true }\n${ORDERED_YAML}    access_policy:`);
    expect((await logOf(repoDir))[0]).toBe('omar@acme.com: Add dimension "Ordered at"');
    expect(await runCommand("draft.list", { kind: "dimension" }, omar)).toEqual({
      ok: true,
      result: [],
    });
  });

  it("keeps a finance-only column restricted from draft through publish", async () => {
    const repoDir = await repoWithMarts();
    const omar = as("omar@acme.com", repoDir);
    const cost = { cube: "orders", column: "cost", title: "Unit cost", type: "number" };
    const name = "orders.cost";
    const restricted = { ok: true, result: { name, visibleTo: ["finance"] } } as const;
    expect(await runCommand("dimension.draft", cost, omar)).toMatchObject(restricted);
    cubeRuns(name);
    expect(await runCommand("draft.publish", { kind: "dimension", name }, omar)).toMatchObject(
      restricted,
    );
    expect(await ordersIn(repoDir)).toContain(
      'member_level: { includes: "*", excludes: [cogs, cost] }',
    );
  });

  it("saves nothing when Cube can't run the dimension, and keeps the draft", async () => {
    const repoDir = await repoWithMarts();
    const omar = as("omar@acme.com", repoDir);
    await runCommand("dimension.draft", ORDERED, omar);
    const published = await runCommand(
      "draft.publish",
      { kind: "dimension", name: DIMENSION.dimension },
      omar,
    );
    expect(text(published)).toContain(
      "Cube couldn't run orders.ordered_at, so nothing was published.",
    );
    expect(await ordersIn(repoDir)).toBe(ORDERS);
    expect(await runCommand("draft.list", { kind: "dimension" }, omar)).toMatchObject({
      ok: true,
      result: [{ name: DIMENSION.dimension, version: 1 }],
    });
  });

  it("changes a dimension made in Dipper in place when it is drafted again", async () => {
    const repoDir = await repoWithMarts();
    const omar = as("omar@acme.com", repoDir);
    expect((await publishDrafted(ORDERED, omar)).ok).toBe(true);
    const again = { ...ORDERED, title: "Order date", description: "When the order was placed." };
    expect(await publishDrafted(again, omar)).toMatchObject({
      ok: true,
      result: { changes: true },
    });
    const after = await ordersIn(repoDir);
    expect(after.match(/name: ordered_at/g)).toHaveLength(1);
    expect(after).toContain("title: Order date");
    expect((await logOf(repoDir))[0]).toBe('omar@acme.com: Change dimension "Order date"');
  });

  it("unlists a dimension, and lists it again when drafted without unlisted", async () => {
    const repoDir = await repoWithMarts();
    const omar = as("omar@acme.com", repoDir);
    const drafted = await runCommand("dimension.draft", { ...ORDERED, unlisted: true }, omar);
    expect(drafted).toMatchObject({ ok: true, result: { name: "orders.ordered_at" } });
    expect(text(drafted)).toContain("unlisted: true");
    expect((await publishDrafted({ ...ORDERED, unlisted: true }, omar)).ok).toBe(true);
    expect(await ordersIn(repoDir)).toContain("unlisted: true");
    expect((await publishDrafted(ORDERED, omar)).ok).toBe(true);
    expect(await ordersIn(repoDir)).not.toContain("unlisted");
  });
});

describe("a dimension written in the model by hand", () => {
  it("is drafted while a metric reads it, naming the metric", async () => {
    const repoDir = await repoWithMarts();
    const omar = as("omar@acme.com", repoDir);
    await writeFile(
      join(repoDir, "model", "cubes", "orders.yml"),
      ORDERS.replace(
        "type: sum\n",
        'type: sum\n      - name: buyers\n        sql: "{email}"\n        type: count_distinct\n',
      ),
    );
    const email = { cube: "orders", column: "customer_email", name: "email", type: "string" };
    expect(
      await runCommand("dimension.draft", { ...email, title: "Customer email" }, omar),
    ).toMatchObject({ ok: true, result: { changes: true, uses: ["orders.buyers"] } });
  });

  it("changes in place, and stays flagged as personal data", async () => {
    const repoDir = await repoWithMarts();
    const email = { cube: "orders", column: "customer_email", name: "email", type: "string" };
    const published = await publishDrafted(
      { ...email, title: "Customer email", aliases: ["contact"] },
      as("omar@acme.com", repoDir),
    );
    expect(published).toMatchObject({ ok: true, result: { changes: true } });
    expect(text(published)).toContain("written in the model by hand");
    expect(await ordersIn(repoDir)).toBe(
      ORDERS.replace(
        "      - name: email\n",
        "      - name: email\n        title: Customer email\n",
      ).replace("meta: { pii: true }", "meta: { pii: true, aliases: [contact] }"),
    );
  });

  it("is unlisted in place, keeping its flag", async () => {
    const repoDir = await repoWithMarts();
    const email = { cube: "orders", column: "customer_email", name: "email", type: "string" };
    const published = await publishDrafted(
      { ...email, title: "Customer email", unlisted: true },
      as("omar@acme.com", repoDir),
    );
    expect(published).toMatchObject({ ok: true, result: { changes: true } });
    expect(await ordersIn(repoDir)).toContain("meta: { pii: true, unlisted: true }");
  });
});
