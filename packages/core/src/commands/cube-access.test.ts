// Changing who sees a whole cube (concept/metrics.md#changing-who-sees-a-cube), over a made-up
// client repo and a fake Cube.
import { mkdir, writeFile } from "node:fs/promises";
import type { ServerResponse } from "node:http";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { Context, Envelope } from "../command.ts";
import { startFakeCube } from "../cube/fake.ts";
import { runCommand } from "../registry.ts";
import { logOf } from "./client-repo.ts";
import { authorIn, ORDERS, ordersIn, repoWithModel, resetCube } from "../test/metric-repo.ts";
import { fakeCube } from "../test/fake-cube.ts";

const fake = fakeCube(resetCube);

/** Omar, a developer, in a new repo. Everyone sees orders but its cost, which finance sees. */
async function omar(): Promise<{ repoDir: string; who: Context }> {
  const repoDir = await repoWithModel();
  const who = authorIn(fake, "omar@acme.com", repoDir);
  return { repoDir, who };
}

/** Cube, once it can run the cube's first metric. */
function cubeRuns(): void {
  fake.replies.push({
    annotation: { measures: {}, dimensions: {}, timeDimensions: {} },
    data: [{ "orders.count": 1 }],
  });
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
  it("narrows a cube to the groups named, and says who stops seeing what", async () => {
    const { repoDir, who } = await omar();
    const drafted = await runCommand(
      "cube.access.draft",
      { cube: "orders", groups: ["finance", "marketing"] },
      who,
    );
    expect(drafted).toMatchObject({
      ok: true,
      result: {
        name: "orders",
        file: "model/cubes/orders.yml",
        groups: ["finance", "marketing"],
        gains: [],
        loses: ["everyone"],
        policy:
          '- group: finance\n  member_level: { includes: "*" }\n- group: marketing\n  member_level: { includes: "*", excludes: [cogs] }\n',
        members: [
          {
            name: "orders.count",
            title: "Orders",
            before: ["everyone", "finance", "marketing"],
            after: ["finance", "marketing"],
          },
          { name: "orders.cogs", before: ["finance"], after: ["finance"] },
          { name: "orders.email", after: ["finance", "marketing"] },
        ],
        uses: ["the app sales"],
        version: 1,
      },
    });
    expect(text(drafted)).toContain(
      "Publishing hides orders from everyone who isn't in finance or marketing. It is used by the app sales, which shows them nothing from it after.",
    );
    // A draft changes nothing.
    expect(text(drafted)).not.toContain("Publishing shows");
    await expect(ordersIn(repoDir)).resolves.toBe(ORDERS);
  });

  it("shows a new group what every group sees now, and no member only some see", async () => {
    const { repoDir, who } = await omar();
    const narrowed = COSTS.replace(
      '        member_level: { includes: "*" }\n',
      '        member_level: { includes: "*" }\n      - group: lake\n        member_level: { includes: [count] }\n',
    );
    await writeFile(join(repoDir, "model", "cubes", "costs.yml"), narrowed);
    const drafted = await runCommand(
      "cube.access.draft",
      { cube: "costs", groups: ["finance", "lake", "pii"] },
      who,
    );
    expect(drafted).toMatchObject({
      ok: true,
      result: {
        gains: ["pii"],
        loses: [],
        policy:
          '- group: finance\n  member_level: { includes: "*" }\n- group: lake\n  member_level: { includes: [count] }\n- group: pii\n  member_level: { includes: "*", excludes: [total] }\n',
      },
    });
    expect(text(drafted)).toContain(
      "Publishing shows Costs to pii: 1 of its 2 metrics and dimensions. costs.total stays hidden from pii, since not every group that sees the cube now sees it. Draft it with pii among its groups to show it.",
    );
  });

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

  it("refuses a group everyone already covers, the groups the cube has, and a group nobody has", async () => {
    const { who } = await omar();
    const draft = async (groups: string[]): Promise<string> =>
      text(await runCommand("cube.access.draft", { cube: "orders", groups }, who));
    await expect(draft(["everyone", "finance", "marketing"])).resolves.toBe(
      "everyone holds every person, so marketing sees orders through it already. Name everyone without marketing, or leave everyone out to show the cube to fewer people.",
    );
    await expect(draft(["finance", "everyone"])).resolves.toBe(
      "orders is already for everyone and finance, so there is nothing to change.",
    );
    await expect(draft(["finance", "ops"])).resolves.toBe("access.yaml has no group ops.");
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
      "The orders cube extends another cube or has an access policy line with no group, so Dipper can't tell who sees it now. Change who sees it in the client repo.",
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
    await expect(ordersIn(repoDir)).resolves.toBe(ORDERS);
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
    await expect(ordersIn(repoDir)).resolves.toBe(
      ORDERS.replace(
        POLICY,
        '    access_policy:\n      - group: finance\n        member_level: { includes: "*" }\n',
      ),
    );
    await expect(logOf(repoDir)).resolves.toContain('omar@acme.com: Change who sees cube "orders"');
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
        response.end(
          JSON.stringify({
            annotation: { measures: {}, dimensions: {}, timeDimensions: {} },
            data: [],
          }),
        );
        expect(revised).toMatchObject({ ok: true, result: { version: 2 } });
        await expect(publishing).resolves.toMatchObject({ ok: false, error: { code: "conflict" } });
        await expect(ordersIn(repoDir)).resolves.toBe(ORDERS);
        await expect(logOf(repoDir)).resolves.toEqual(before);
        await expect(
          runCommand("draft.get", { kind: "cube.access", name: named.cube }, who),
        ).resolves.toMatchObject({
          ok: true,
          result: { version: 2, definition: { groups: ["marketing"] } },
        });
      } finally {
        held.close();
      }
    },
  );

  it("refuses a draft that changed since it was read, and writes nothing Cube can't run", async () => {
    const { repoDir, who } = await omar();
    await runCommand("cube.access.draft", { cube: "orders", groups: ["finance"] }, who);
    await runCommand("cube.access.draft", { cube: "orders", groups: ["marketing"] }, who);
    const stale = await runCommand(
      "draft.publish",
      { kind: "cube.access", name: "orders", version: 1 },
      who,
    );
    expect(text(stale)).toContain("The draft of orders changed since you read it.");
    const previewed = await runCommand(
      "draft.preview",
      { kind: "cube.access", name: "orders" },
      who,
    );
    expect(previewed).toMatchObject({ ok: true, result: { groups: ["marketing"], version: 2 } });
    fake.replies.push({ error: "Compile error" });
    const failed = await runCommand(
      "draft.publish",
      { kind: "cube.access", name: "orders", version: 2 },
      who,
    );
    expect(text(failed)).toContain("Cube couldn't run orders, so nothing was published.");
    await expect(ordersIn(repoDir)).resolves.toBe(ORDERS);
  });

  it("is for admins too, who add no cube", async () => {
    const { repoDir, who } = await omar();
    // Nia is an admin with the viewer role.
    const nia = { ...who, ...authorIn(fake, "nia@acme.com", repoDir) };
    const change = { cube: "orders", groups: ["finance"] };
    await expect(runCommand("cube.access.draft", change, nia)).resolves.toMatchObject({
      ok: true,
      result: { loses: ["everyone"], version: 1 },
    });
    await expect(
      runCommand("draft.preview", { kind: "cube.access", name: "orders" }, nia),
    ).resolves.toMatchObject({ ok: true });
    await expect(runCommand("cube.draft", { mart: "fct_orders" }, nia)).resolves.toMatchObject({
      ok: false,
      error: { code: "forbidden" },
    });
    // draft.list shows her only the kinds she may see, and the others are refused by name.
    await expect(runCommand("draft.list", {}, nia)).resolves.toMatchObject({
      ok: true,
      result: [{ kind: "cube.access", name: "orders", version: 1 }],
    });
    await expect(runCommand("draft.list", { kind: "metric" }, nia)).resolves.toMatchObject({
      ok: false,
      error: { code: "forbidden" },
    });
  });

  it("is for the people who may change the model, with the drafts they share", async () => {
    const { repoDir, who } = await omar();
    const sam = { ...who, ...authorIn(fake, "sam@acme.com", repoDir) };
    const refused = await runCommand(
      "cube.access.draft",
      { cube: "orders", groups: ["finance"] },
      sam,
    );
    expect(refused).toMatchObject({ ok: false, error: { code: "forbidden" } });
    await runCommand("cube.access.draft", { cube: "orders", groups: ["finance"] }, who);
    const listed = await runCommand("draft.list", { kind: "cube.access" }, who);
    expect(listed).toMatchObject({
      ok: true,
      result: [{ name: "orders", groups: ["finance"], by: "omar@acme.com", version: 1 }],
    });
    const dropped = await runCommand("draft.discard", { kind: "cube.access", name: "orders" }, who);
    expect(dropped).toMatchObject({ ok: true, result: { definition: { groups: ["finance"] } } });
  });
});
