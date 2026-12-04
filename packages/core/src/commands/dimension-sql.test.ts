// A dimension written as SQL over its mart's columns, the date a cube's metrics are counted by,
// and dimension.get (concept/metrics.md#adding-a-dimension), over made-up client repos with a dbt
// project and a fake Cube.
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { Context, Envelope } from "../command.ts";
import { runCommand } from "../registry.ts";
import { repoWithMarts } from "../test/cube-repo.ts";
import { fakeCube } from "../test/fake-cube.ts";
import { authorIn, ORDERS, ordersIn, resetCube } from "../test/metric-repo.ts";

const fake = fakeCube(resetCube);

/** The orders cube with a date its metrics are counted by, written by hand. */
const DATED = ORDERS.replace(
  "    sql_table: lake.marts.fct_orders\n",
  "    sql_table: lake.marts.fct_orders\n    meta: { date: ordered_at }\n",
).replace(
  "    access_policy:",
  "      - name: ordered_at\n        sql: ordered_at\n        type: time\n    access_policy:",
);

/** Omar, a developer, in a new repo, with the orders cube as given. */
async function omar(orders = ORDERS): Promise<{ repoDir: string; who: Context }> {
  const repoDir = await repoWithMarts();
  await writeFile(join(repoDir, "model", "cubes", "orders.yml"), orders);
  const who = authorIn(fake, "omar@acme.com", repoDir);
  return { repoDir, who };
}

/** Cube, once it can run the dimension. */
function cubeRuns(name: string): void {
  fake.members.get("everyone")?.push({ name, kind: "dimension", type: "time" });
  fake.replies.push({
    annotation: { measures: {}, dimensions: {}, timeDimensions: {} },
    data: [{ [name]: "2026-01-01" }],
  });
}

const text = (envelope: Envelope): string =>
  envelope.ok ? JSON.stringify(envelope.result) : envelope.error.message;

const DAY = {
  cube: "orders",
  name: "order_day",
  title: "Order day",
  type: "time",
  sql: "CAST(ordered_at AS TIMESTAMP)",
};

describe("a dimension written as SQL", () => {
  it("is drafted over the mart's columns and published as written", async () => {
    const { repoDir, who } = await omar();
    const drafted = await runCommand("dimension.draft", DAY, who);
    expect(drafted).toMatchObject({ ok: true, result: { name: "orders.order_day" } });
    expect(text(drafted)).toContain("sql: CAST(ordered_at AS TIMESTAMP)");
    cubeRuns("orders.order_day");
    const published = await runCommand(
      "draft.publish",
      { kind: "dimension", name: "orders.order_day" },
      who,
    );
    expect(published.ok).toBe(true);
    await expect(ordersIn(repoDir)).resolves.toContain(
      "      - name: order_day\n        title: Order day\n        sql: CAST(ordered_at AS TIMESTAMP)\n        type: time\n",
    );
  });

  it("can count from now, written as SQL's CURRENT_TIMESTAMP", async () => {
    const { who } = await omar();
    const drafted = await runCommand(
      "dimension.draft",
      {
        ...DAY,
        name: "days_since_order",
        type: "number",
        sql: "DATEDIFF('day', {CUBE}.ordered_at, CURRENT_TIMESTAMP)",
      },
      who,
    );
    expect(drafted).toMatchObject({ ok: true, result: { name: "orders.days_since_order" } });
  });

  it("is refused when it could read past the mart, or names nothing Dipper can check", async () => {
    const { who } = await omar();
    const draft = async (change: object): Promise<string> =>
      text(await runCommand("dimension.draft", { ...DAY, ...change }, who));
    await expect(draft({ sql: "(SELECT max(x) FROM lake.raw.t)" })).resolves.toBe(
      "The dimension's sql can't hold a subquery.",
    );
    await expect(draft({ sql: "CAST(shipped_at AS TIMESTAMP)" })).resolves.toContain(
      "fct_orders has no column shipped_at in the dbt project's YAML",
    );
    await expect(draft({ sql: "{count} + 1" })).resolves.toBe(
      "orders.count isn't a dimension. A dimension's sql reads the mart's columns and other dimensions, not metrics or segments.",
    );
    await expect(draft({ column: "ordered_at" })).resolves.toBe(
      "Give the dimension a column or sql, not both.",
    );
    await expect(draft({ sql: undefined })).resolves.toBe(
      "Give the dimension a column of the mart, or sql over its columns.",
    );
    await expect(draft({ name: undefined })).resolves.toBe(
      "A dimension written as sql needs a name, such as order_day.",
    );
  });

  it("is flagged as personal data when any column it reads is", async () => {
    const { who } = await omar();
    const drafted = await runCommand(
      "dimension.draft",
      { ...DAY, name: "domain", type: "string", sql: "split_part(customer_email, '@', 2)" },
      who,
    );
    expect(text(drafted)).toContain("pii: true");
  });
});

describe("a dimension that reads other dimensions in braces", () => {
  it("is flagged as personal data when a dimension it reads is", async () => {
    const { who } = await omar();
    const drafted = await runCommand(
      "dimension.draft",
      { ...DAY, name: "domain", type: "string", sql: "split_part({email}, '@', 2)" },
      who,
    );
    expect(drafted.ok).toBe(true);
    expect(text(drafted)).toContain("pii: true");
  });

  it("is refused when it would read itself, however far round", async () => {
    const looped = ORDERS.replace(
      "    access_policy:",
      [
        "      - name: order_day",
        "        sql: CAST(ordered_at AS TIMESTAMP)",
        "        type: time",
        "        meta: { made_in_dipper: true }",
        "      - name: order_week",
        "        sql: date_trunc('week', {order_day})",
        "        type: time",
        "    access_policy:",
      ].join("\n"),
    );
    const { who } = await omar(looped);
    const drafted = await runCommand(
      "dimension.draft",
      { ...DAY, sql: "CAST({order_week} AS TIMESTAMP)" },
      who,
    );
    expect(text(drafted)).toBe(
      "orders.order_day would read itself through the dimensions in braces. Read the mart's columns instead.",
    );
  });
});

describe("the date a cube's metrics are counted by", () => {
  const ORDERED = { cube: "orders", name: "ordered_at", title: "Ordered at", type: "time" };

  it("changes in place while it stays a time, and says the cube's metrics are counted by it", async () => {
    const { repoDir, who } = await omar(DATED);
    const drafted = await runCommand(
      "dimension.draft",
      { ...ORDERED, sql: "CAST(ordered_at AS TIMESTAMP)" },
      who,
    );
    expect(drafted).toMatchObject({ ok: true, result: { changes: true } });
    expect(text(drafted)).toContain(
      "orders.ordered_at is the date the cube's metrics are counted by, so publishing moves which day every metric of orders counts a row on.",
    );
    cubeRuns("orders.ordered_at");
    const published = await runCommand(
      "draft.publish",
      { kind: "dimension", name: "orders.ordered_at" },
      who,
    );
    expect(published.ok).toBe(true);
    await expect(ordersIn(repoDir)).resolves.toContain(
      "      - name: ordered_at\n        title: Ordered at\n        sql: CAST(ordered_at AS TIMESTAMP)\n        type: time\n",
    );
  });

  it("can't become another type, and can't be removed", async () => {
    const { who } = await omar(DATED);
    const drafted = await runCommand(
      "dimension.draft",
      { ...ORDERED, column: "ordered_at", type: "string" },
      who,
    );
    expect(text(drafted)).toBe(
      "orders.ordered_at is the date the cube's metrics are counted by, so it stays a time. Change the cube's date with cube.change first.",
    );
    const removed = await runCommand("dimension.remove", { dimension: "orders.ordered_at" }, who);
    expect(text(removed)).toBe(
      "orders.ordered_at is the date the cube's metrics are counted by, so it can't be removed. Change the cube's date with cube.change first.",
    );
  });
});

describe("dimension.get", () => {
  it("returns a dimension as the model has it, with its SQL and who sees it", async () => {
    const { who } = await omar(DATED);
    await expect(runCommand("dimension.get", { dimension: "orders.email" }, who)).resolves.toEqual({
      ok: true,
      result: {
        name: "orders.email",
        title: "email",
        sql: "customer_email",
        type: "string",
        pii: true,
        key: false,
        date: false,
        visibleTo: ["everyone"],
        uses: [],
        file: "model/cubes/orders.yml",
      },
    });
    await expect(
      runCommand("dimension.get", { dimension: "orders.ordered_at" }, who),
    ).resolves.toMatchObject({ ok: true, result: { date: true, type: "time" } });
    const missing = await runCommand("dimension.get", { dimension: "orders.nope" }, who);
    expect(text(missing)).toBe("orders has no dimension named nope.");
  });
});
