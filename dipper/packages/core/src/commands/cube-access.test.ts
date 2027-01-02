// Changing who sees a whole cube (concept/metrics.md#changing-who-sees-a-cube), over a made-up
// client repo and a fake Cube.
import { mkdir, writeFile } from "node:fs/promises";
import type { ServerResponse } from "node:http";
import { join } from "node:path";
import { describe, expect, it } from "bun:test";
import type { Context } from "../command.ts";
import type { Envelope } from "../calls/command.ts";
import { startFakeCube } from "../cube/fake.ts";
import { runCommand } from "../registry.ts";
import { logOf } from "../test/client-repo.ts";
import { authorIn, ORDERS, ordersIn, repoWithModel, resetCube } from "../test/metric-repo.ts";
import { cubeReply, fakeCube } from "../test/fake-cube.ts";

const fake = fakeCube(resetCube);

/** Omar, a developer, in a new repo. Everyone sees orders but its cost, which finance sees. */
async function omar(): Promise<{ repoDir: string; who: Context }> {
  const repoDir = await repoWithModel();
  const who = authorIn(fake, "omar@acme.com", repoDir);
  return { repoDir, who };
}

/** Cube, once it can run the cube's first metric. */
function cubeRuns(): void {
  fake.replies.push(cubeReply([{ "orders.count": 1 }]));
}

const text = (envelope: Envelope): string =>
  envelope.ok ? JSON.stringify(envelope.result) : envelope.error.message;

const POLICY = ORDERS.slice(ORDERS.indexOf("    access_policy:"));

/** A second cube on the orders mart, for finance alone, that adds up the cost. */
const COSTS = `cubes:
  - name: costs
    title: Costs
    sql_table: lake.marts.fct_orders
    measures:
      - name: count
        type: count
      - name: total
        title: Total cost
        sql: cost
        type: sum
    access_policy:
      - group: finance
        member_level: { includes: "*" }
`;

describe("cube.access.draft", () => {
  it("never shows a new group a column another cube on the mart hides from it", async () => {
    const { repoDir, who } = await omar();
    await writeFile(join(repoDir, "model", "cubes", "costs.yml"), COSTS);
    const drafted = await runCommand(
      "cube.access.draft",
      { cube: "costs", groups: ["finance", "marketing"] },
      who,
    );
    expect(drafted).toMatchObject({
      ok: true,
      result: {
        gains: ["marketing"],
        members: [
          { name: "costs.count", before: ["finance"], after: ["finance", "marketing"] },
          { name: "costs.total", before: ["finance"], after: ["finance"] },
        ],
      },
    });
    expect(text(drafted)).toContain(
      "costs.total stays hidden from marketing, since the orders cube hides cost from it.",
    );
  });

  it("keeps a hidden column from a new group through the members that read it", async () => {
    const { repoDir, who } = await omar();
    const derived = `      - name: rate
        sql: "1.0 * {doubled} / NULLIF({count}, 0)"
        type: number
      - name: doubled
        sql: "{spent} * 2"
        type: sum
    dimensions:
      - name: spent
        sql: cost
        type: number
    access_policy:`;
    await writeFile(
      join(repoDir, "model", "cubes", "costs.yml"),
      COSTS.replace("    access_policy:", derived),
    );
    const drafted = await runCommand(
      "cube.access.draft",
      { cube: "costs", groups: ["finance", "marketing"] },
      who,
    );
    expect(drafted).toMatchObject({
      ok: true,
      result: {
        members: [
          { name: "costs.count", after: ["finance", "marketing"] },
          { name: "costs.total", after: ["finance"] },
          { name: "costs.rate", after: ["finance"] },
          { name: "costs.doubled", after: ["finance"] },
          { name: "costs.spent", after: ["finance"] },
        ],
      },
    });
  });

  it("refuses a group everyone already covers, the groups the cube has, and a group nobody has", async () => {
    const { who } = await omar();
    const draft = async (groups: string[]): Promise<string> =>
      text(await runCommand("cube.access.draft", { cube: "orders", groups }, who));
    expect(await draft(["everyone", "finance", "marketing"])).toBe(
      "everyone holds every person, so marketing sees orders through it already. Name everyone without marketing, or leave everyone out to show the cube to fewer people.",
    );
    expect(await draft(["finance", "everyone"])).toBe(
      "orders is already for everyone and finance, so there is nothing to change.",
    );
    expect(await draft(["finance", "ops"])).toBe("access.yaml has no group ops.");
  });

  it("refuses a cube that extends another, whose policy Dipper can't read", async () => {
    const { repoDir, who } = await omar();
    await writeFile(
      join(repoDir, "model", "cubes", "orders.yml"),
      ORDERS.replace("    sql_table:", "    extends: base\n    sql_table:"),
    );
    const drafted = await runCommand(
      "cube.access.draft",
      { cube: "orders", groups: ["finance"] },
      who,
    );
    expect(text(drafted)).toBe(
      "The orders cube extends another cube or has an access policy line with no group, so Dipper can't tell who sees it now. Change who sees it with cube.edit, which changes the file itself.",
    );
  });
});

describe("draft.publish of who sees a cube", () => {
  it("blocks narrowing a source while a managed view would still expose its measure", async () => {
    const { repoDir, who } = await omar();
    await mkdir(join(repoDir, "model/views"));
    await writeFile(
      join(repoDir, "model/views/order_summary.yml"),
      `views:
  - name: order_summary
    meta: { made_in_dipper: true }
    cubes:
      - join_path: orders
        includes: [{ name: count, alias: order_count }]
    access_policy: [{ group: everyone, member_level: { includes: [order_count] } }]
`,
    );
    await runCommand("cube.access.draft", { cube: "orders", groups: ["finance"] }, who);
    const result = await runCommand(
      "draft.publish",
      { kind: "cube.access", name: "orders", version: 1 },
      who,
    );
    expect(result).toMatchObject({ ok: false, error: { code: "conflict" } });
    expect(text(result)).toContain("View order_summary: everyone can't query orders.count");
    expect(await ordersIn(repoDir)).toBe(ORDERS);
  });

  it("writes the policy alone, once Cube runs the cube, and commits as the person", async () => {
    const { repoDir, who } = await omar();
    await runCommand("cube.access.draft", { cube: "orders", groups: ["finance"] }, who);
    cubeRuns();
    const published = await runCommand(
      "draft.publish",
      { kind: "cube.access", name: "orders", version: 1 },
      who,
    );
    expect(published).toMatchObject({ ok: true, result: { groups: ["finance"] } });
    expect(await ordersIn(repoDir)).toBe(
      ORDERS.replace(
        POLICY,
        '    access_policy:\n      - group: finance\n        member_level: { includes: "*" }\n',
      ),
    );
    expect(await logOf(repoDir)).toContain('omar@acme.com: Change who sees cube "orders"');
    const again = await runCommand("draft.get", { kind: "cube.access", name: "orders" }, who);
    expect(text(again)).toContain("There is no draft of orders.");
  });

  it.each([{}, { version: 1 }])(
    "refuses a draft edited during Cube's check with %j",
    async (input) => {
      const { repoDir, who } = await omar();
      const named = { cube: "orders" };
      await runCommand("cube.access.draft", { ...named, groups: ["finance"] }, who);
      const before = await logOf(repoDir);
      const checking = Promise.withResolvers<ServerResponse>();
      const held = await startFakeCube({
        load: (_query, response) => {
          checking.resolve(response);
        },
      });
      resetCube(held);
      try {
        const publishing = runCommand(
          "draft.publish",
          { kind: "cube.access", name: named.cube, ...input },
          { ...who, cube: held.cube },
        );
        const response = await checking.promise;
        const revised = await runCommand(
          "cube.access.draft",
          { ...named, groups: ["marketing"], version: 1 },
          who,
        );
        response.end(JSON.stringify(cubeReply([])));
        expect(revised).toMatchObject({ ok: true, result: { version: 2 } });
        expect(await publishing).toMatchObject({ ok: false, error: { code: "conflict" } });
        expect(await ordersIn(repoDir)).toBe(ORDERS);
        expect(await logOf(repoDir)).toEqual(before);
        expect(
          await runCommand("draft.get", { kind: "cube.access", name: named.cube }, who),
        ).toMatchObject({
          ok: true,
          result: { version: 2, definition: { groups: ["marketing"] } },
        });
      } finally {
        held.close();
      }
    },
  );

  it("is for admins too, who add no cube", async () => {
    const { repoDir, who } = await omar();
    // Nia is an admin with the viewer role.
    const nia = { ...who, ...authorIn(fake, "nia@acme.com", repoDir) };
    const change = { cube: "orders", groups: ["finance"] };
    expect(await runCommand("cube.access.draft", change, nia)).toMatchObject({
      ok: true,
      result: { loses: ["everyone"], version: 1 },
    });
    expect(
      await runCommand("draft.preview", { kind: "cube.access", name: "orders" }, nia),
    ).toMatchObject({ ok: true });
    expect(await runCommand("cube.draft", { mart: "fct_orders" }, nia)).toMatchObject({
      ok: false,
      error: { code: "forbidden" },
    });
    // draft.list shows her only the kinds she may see, and the others are refused by name.
    expect(await runCommand("draft.list", {}, nia)).toMatchObject({
      ok: true,
      result: [{ kind: "cube.access", name: "orders", version: 1 }],
    });
    expect(await runCommand("draft.list", { kind: "metric" }, nia)).toMatchObject({
      ok: false,
      error: { code: "forbidden" },
    });
  });
});
