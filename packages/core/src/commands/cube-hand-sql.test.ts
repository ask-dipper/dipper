// A cube written by hand with SQL of its own (concept/metrics.md#changing-a-cube): cube.change
// names the dbt mart whose columns its SQL returns, in meta.mart, and dimension.draft then reads
// that mart's columns, over a made-up client repo with a small dbt project and a fake Cube.
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { Envelope } from "../command.ts";
import { git } from "../repo/git.ts";
import { runCommand } from "../registry.ts";
import { failed } from "./client-repo.ts";
import { cubeAnswers, repoWithMarts } from "../test/cube-repo.ts";
import { fakeCube } from "../test/fake-cube.ts";
import { authorIn, ORDERS, resetCube } from "../test/metric-repo.ts";

const fake = fakeCube(resetCube);

const HAND = "sql: SELECT * FROM lake.marts.fct_orders WHERE NOT is_test";

/** Orders, read by SQL written by hand, and with meta naming its mart where given. */
const handOrders = (meta = ""): string =>
  ORDERS.replace("sql_table: lake.marts.fct_orders\n", `${HAND}\n${meta}`);

/** A second hand-written cube on the orders mart, which reads every order on the web. */
const WEB_ORDERS = `cubes:
  - name: web_orders
    sql: SELECT * FROM lake.marts.fct_orders WHERE channel = 'web'
    meta:
      mart: fct_orders
    measures:
      - name: count
        type: count
`;

/** Omar, a developer, in a repo whose orders cube is written as given. */
async function omar(orders: string) {
  const repoDir = await repoWithMarts();
  const file = join(repoDir, "model", "cubes", "orders.yml");
  await writeFile(file, orders);
  await writeFile(join(repoDir, "model", "cubes", "web_orders.yml"), WEB_ORDERS);
  await git(repoDir, ["add", "."]);
  const setup = ["-c", "user.name=Setup", "-c", "user.email=setup@acme.com"];
  await git(repoDir, [...setup, "commit", "--quiet", "--message=Write orders by hand"]);
  return {
    who: authorIn(fake, "omar@acme.com", repoDir),
    orders: async () => readFile(file, "utf8"),
  };
}

const text = (envelope: Envelope): string =>
  envelope.ok ? JSON.stringify(envelope.result) : envelope.error.message;

const ORDERED = { cube: "orders", column: "ordered_at", title: "Ordered at", type: "time" };

describe("dimension.draft on a cube with SQL written by hand", () => {
  it("is refused while the cube names no mart, and says how to name one", async () => {
    const { who } = await omar(handOrders());
    await expect(runCommand("dimension.draft", ORDERED, who)).resolves.toEqual(
      failed(
        "invalid_file",
        "The orders cube reads SQL of its own, so Dipper can't tell what columns it has. Name the dbt mart whose columns its SQL returns with cube.change and mart first.",
      ),
    );
  });

  it("reads the columns of the mart its meta names", async () => {
    const { who } = await omar(handOrders("    meta: { mart: fct_orders }\n"));
    const drafted = await runCommand("dimension.draft", ORDERED, who);
    expect(drafted).toMatchObject({ ok: true, result: { name: "orders.ordered_at" } });
    const odd = await runCommand("dimension.draft", { ...ORDERED, column: "nope" }, who);
    expect(text(odd)).toContain("fct_orders has no column nope");
  });

  it("flags a column another cube on the mart flags as customer details", async () => {
    const { who } = await omar(handOrders("    meta: { mart: fct_orders }\n"));
    const email = {
      cube: "web_orders",
      column: "customer_email",
      name: "email",
      title: "Email",
      type: "string",
      pii: false,
    };
    const drafted = await runCommand("dimension.draft", email, who);
    expect(text(drafted)).toContain("pii: true");
  });
});

describe("cube.change of the mart of a cube with SQL written by hand", () => {
  it("names the mart in the cube's meta and leaves its SQL, once Cube runs every metric", async () => {
    const { who, orders } = await omar(handOrders());
    cubeAnswers(fake, "finance", { "orders.count": 4, "orders.cogs": 12 });
    await expect(
      runCommand("cube.change", { cube: "orders", mart: "fct_orders" }, who),
    ).resolves.toMatchObject({ ok: true });
    const changed = await orders();
    expect(changed).toContain(`    ${HAND}\n`);
    expect(changed).toContain("mart: fct_orders");
    expect(changed).not.toContain("sql_table");
  });

  it("refuses a mart without a column the cube reads, and a table", async () => {
    const { who } = await omar(handOrders());
    const moved = await runCommand("cube.change", { cube: "orders", mart: "fct_events" }, who);
    expect(text(moved)).toContain("fct_events has no column cost");
    const table = { cube: "orders", mart: "fct_orders", table: "lake.marts.fct_orders" };
    await expect(runCommand("cube.change", table, who)).resolves.toEqual(
      failed(
        "invalid_input",
        "The orders cube reads SQL of its own, not a table, so give it a mart and no table.",
      ),
    );
  });
});
