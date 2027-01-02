// Changing and removing a published cube (concept/metrics.md#changing-a-cube, #removing-a-cube),
// over a made-up client repo and a fake Cube.
import { readdirSync, readFileSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "bun:test";
import { cubesIn } from "../model/model.ts";
import { runCommand } from "../registry.ts";
import { commitAll } from "../test/client-repo.ts";
import { repoWithMarts } from "../test/cube-repo.ts";
import { cubeReply, fakeCube } from "../test/fake-cube.ts";
import { authorIn, resetCube } from "../test/metric-repo.ts";

const fake = fakeCube((cube) => {
  resetCube(cube);
  // A metric the model hides, such as sales.raw_rows, isn't among the members Cube shows.
  const shown = ["sales.dipper_rows", "sales.dipper_keys", "sales.count"];
  cube.members.set("everyone", [
    ...(cube.members.get("everyone") ?? []),
    ...shown.map((name) => ({ name, kind: "measure" as const })),
  ]);
});

/** Omar, a developer, in a repo whose model also holds this file, and any others beside it. */
async function withFile(text: string, beside: Readonly<Record<string, string>> = {}) {
  const repoDir = await repoWithMarts();
  const cubes = join(repoDir, "model", "cubes");
  const path = join(cubes, "sales.yml");
  for (const [file, each] of Object.entries({ ...beside, "sales.yml": text })) {
    await writeFile(join(cubes, file), each);
  }
  await commitAll(repoDir, "Add sales");
  const who = authorIn(fake, "omar@acme.com", repoDir);
  return { who, read: async () => readFile(path, "utf8") };
}

/** Has Cube find the key different on all three rows, and returns the SQL it counted it by. */
function countsKey(cubeDrafts = ""): string[] {
  const sql: string[] = [];
  fake.replies.push(() => {
    for (const draft of readdirSync(cubeDrafts)) {
      const text = readFileSync(join(cubeDrafts, draft, "cubes", "sales.yml"), "utf8");
      sql.push(...(/- name: dipper_keys\n\s+sql: (.*)/.exec(text)?.slice(1) ?? []));
    }
    const counted = { "sales.dipper_rows": 3, "sales.dipper_keys": 3 };
    return cubeReply([counted], {
      measures: { "sales.dipper_rows": "Rows", "sales.dipper_keys": "Keys" },
    });
  });
  return sql;
}

const SALES = `cubes:
  - name: sales
    sql_table: lake.marts.fct_refunds
    joins:
      - name: products
        sql: "{CUBE}.reason = {products}.reason"
        relationship: many_to_one
    measures:
      - name: raw_rows
        type: count
        public: false
      - name: count
        type: count
    dimensions:
      - name: id
        sql: refund_id
        type: number
        primary_key: true
        public: true
`;
const WITHOUT_JOIN = SALES.replace(/ {4}joins:[\s\S]*(?= {4}measures:)/, "");

describe("cube.change of a key", () => {
  it("goes back to a key of several columns the cube already has a dimension for", async () => {
    const { who, read } = await withFile(WITHOUT_JOIN);
    const change = async (primary_key: string | string[]) => {
      countsKey(who.cubeDrafts);
      fake.replies.push(cubeReply([{ "sales.count": 3 }]));
      return runCommand("cube.change", { cube: "sales", primary_key }, who);
    };
    const key = async () =>
      cubesIn("model/cubes/sales.yml", await read())
        .flatMap(({ cube }) => cube.dimensions ?? [])
        .filter((dimension) => dimension.primary_key === true);
    expect(await change(["order_id", "reason"])).toMatchObject({ ok: true });
    const first = await key();
    expect(first).toMatchObject([{ name: "order_id_reason" }]);
    // dbt tests this one, so Cube counts nothing.
    fake.replies.push(cubeReply([{ "sales.count": 3 }]));
    expect(
      await runCommand("cube.change", { cube: "sales", primary_key: "refund_id" }, who),
    ).toMatchObject({ ok: true });
    expect(await key()).toMatchObject([{ name: "id" }]);
    expect(await change(["order_id", "reason"])).toMatchObject({ ok: true });
    expect(await key()).toEqual(first);
    expect(await change(["order_id", "reason"])).toMatchObject({
      ok: false,
      error: { message: "order_id, reason is already the key of sales." },
    });
  });
});

describe("cube.change of a mart", () => {
  it.each([
    ["one dimension", "", '"{CUBE.id}"'],
    [
      "two dimensions",
      "      - { name: market, sql: reason, type: string, primary_key: true }\n",
      "CASE WHEN {CUBE.id} IS NOT NULL AND {CUBE.market} IS NOT NULL",
    ],
  ])(
    "counts a key of %s through the dimensions, whose names aren't columns",
    async (_, more, sql) => {
      const { who } = await withFile(
        `${WITHOUT_JOIN.replace("sql: refund_id", "sql: order_id")}${more}`,
      );
      const counted = countsKey(who.cubeDrafts);
      fake.replies.push(cubeReply([{ "sales.count": 3 }]));
      const changed = await runCommand(
        "cube.change",
        { cube: "sales", mart: "fct_refunds", table: "lake.other.fct_refunds" },
        who,
      );
      expect(changed).toMatchObject({ ok: true });
      expect(counted).toHaveLength(1);
      expect(counted[0]).toContain(sql);
    },
  );
});

describe("cube.join.remove", () => {
  it("has Cube run a metric the cube shows, not its first one, which it hides", async () => {
    const { who, read } = await withFile(SALES);
    fake.replies.push(cubeReply([{ "sales.count": 3 }]));
    const removed = await runCommand("cube.join.remove", { cube: "sales", to: "products" }, who);
    expect(removed).toMatchObject({ ok: true });
    expect(fake.queries).toMatchObject([{ measures: ["sales.count"] }]);
    expect(await read()).toBe(WITHOUT_JOIN);
  });
});

describe("cube.remove", () => {
  const VIEWS = `views:
  - name: shop
    cubes:
      - join_path: products
        includes: [count]
`;

  it("keeps the views of a file that held only the one cube", async () => {
    const { who, read } = await withFile(`# Sales.\n${WITHOUT_JOIN}\n${VIEWS}`);
    fake.replies.push(cubeReply([{ "orders.count": 3 }]));
    const removed = await runCommand("cube.remove", { cube: "sales" }, who);
    expect(removed).toMatchObject({ ok: true });
    expect(await read()).toBe(`# Sales.\n\n${VIEWS}`);
  });

  it("has Cube run what another cube shows, past the ones that show nothing", async () => {
    const hidden = WITHOUT_JOIN.replace("name: sales", "name: archive").replace(
      "      - name: count\n        type: count\n",
      "",
    );
    const { who } = await withFile(WITHOUT_JOIN, { "archive.yml": hidden });
    fake.replies.push(cubeReply([{ "orders.count": 3 }]));
    const removed = await runCommand("cube.remove", { cube: "sales" }, who);
    expect(removed).toMatchObject({ ok: true });
    expect(fake.queries).toMatchObject([{ measures: ["orders.count"] }]);
  });
});
