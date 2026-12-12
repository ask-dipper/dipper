// cube.change over a made-up client repo and a fake Cube: a cube's own title, description, date,
// and sources.
import { writeFileSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "bun:test";
import type { Context, Envelope } from "../command.ts";
import { git } from "../repo/git.ts";
import { runCommand } from "../registry.ts";
import { failed, logOf } from "./client-repo.ts";
import { authorIn, ORDERS, ordersIn, repoWithModel, resetCube } from "../test/metric-repo.ts";
import { fakeCube } from "../test/fake-cube.ts";

/** The orders cube with a key and a time dimension, which a date can name. */
const DATED = ORDERS.replace(
  "    access_policy:",
  "      - name: order_id\n        sql: order_id\n        type: number\n        primary_key: true\n      - name: ordered_at\n        sql: ordered_at\n        type: time\n    access_policy:",
);

/** The join to the calendar that a date brings, as it is written after the cube's other joins. */
const CALENDAR_JOIN = `      - name: calendar
        sql: CAST(timezone('America/New_York', {CUBE}.ordered_at::TIMESTAMPTZ) AS DATE) =
          {calendar}.date_key
        relationship: many_to_one
`;

const fake = fakeCube((cube) => {
  resetCube(cube);
  cube.members
    .get("everyone")
    ?.push({ name: "orders.ordered_at", kind: "dimension", type: "time" });
});

/** A repo whose orders cube has a time dimension, with a person's context. */
async function repoAs(email = "omar@acme.com"): Promise<{ repoDir: string; who: Context }> {
  const repoDir = await repoWithModel();
  await writeFile(join(repoDir, "model", "cubes", "orders.yml"), DATED);
  await git(repoDir, ["add", "."]);
  const setup = ["-c", "user.name=Setup", "-c", "user.email=setup@acme.com"];
  await git(repoDir, [...setup, "commit", "--quiet", "--message=Add ordered_at"]);
  return { repoDir, who: authorIn(fake, email, repoDir) };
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

const DETAILS = {
  cube: "orders",
  title: "Orders",
  description: "One row per order.",
  date: "ordered_at",
  sources: ["shopify.orders"],
};

describe("cube.change", () => {
  it("writes the cube's title, description, date, and sources, and commits as the person", async () => {
    const { repoDir, who } = await repoAs();
    cubeRuns();
    expect(await runCommand("cube.change", DETAILS, who)).toEqual({
      ok: true,
      result: {
        name: "orders",
        file: "model/cubes/orders.yml",
        title: "Orders",
        description: "One row per order.",
        date: "ordered_at",
        sources: ["shopify.orders"],
        calendar: "Joined to the calendar cube on ordered_at.",
      },
    });
    expect(await ordersIn(repoDir)).toBe(
      DATED.replace(
        "  - name: orders\n",
        "  - name: orders\n    title: Orders\n    description: One row per order.\n",
      )
        .replace("    measures:\n", `${CALENDAR_JOIN}    measures:\n`)
        .replace(/$/, "    meta:\n      date: ordered_at\n      sources: [shopify.orders]\n"),
    );
    expect((await logOf(repoDir))[0]).toBe(
      'omar@acme.com: Change cube "Orders", with the calendar cube',
    );
    // Cube ran the cube's first metric by its new date before anything was written.
    expect(fake.queries).toContainEqual(
      expect.objectContaining({
        timeDimensions: [expect.objectContaining({ dimension: "orders.ordered_at" })],
      }),
    );
  });

  it("changes only what it is given, and takes a date or the sources off", async () => {
    const { repoDir, who } = await repoAs();
    cubeRuns();
    expect((await runCommand("cube.change", DETAILS, who)).ok).toBe(true);
    cubeRuns();
    const changed = await runCommand(
      "cube.change",
      { cube: "orders", title: "All orders", date: null, sources: [] },
      who,
    );
    expect(changed).toEqual({
      ok: true,
      result: {
        name: "orders",
        file: "model/cubes/orders.yml",
        title: "All orders",
        description: "One row per order.",
      },
    });
    expect(await ordersIn(repoDir)).toBe(
      DATED.replace(
        "  - name: orders\n",
        "  - name: orders\n    title: All orders\n    description: One row per order.\n",
      ),
    );
  });

  it("sets a cube's icon alone, and takes it off", async () => {
    const { repoDir, who } = await repoAs();
    cubeRuns();
    expect(await runCommand("cube.change", { cube: "orders", icon: "shopping-cart" }, who)).toEqual(
      {
        ok: true,
        result: { name: "orders", file: "model/cubes/orders.yml", icon: "shopping-cart" },
      },
    );
    expect(await ordersIn(repoDir)).toBe(
      DATED.replace(/$/, "    meta:\n      icon: shopping-cart\n"),
    );
    cubeRuns();
    expect(await runCommand("cube.change", { cube: "orders", icon: null }, who)).toEqual({
      ok: true,
      result: { name: "orders", file: "model/cubes/orders.yml" },
    });
    expect(await ordersIn(repoDir)).toBe(DATED);
  });

  it("refuses an icon that isn't an icon's name", async () => {
    const { who } = await repoAs();
    const changed = await runCommand("cube.change", { cube: "orders", icon: "Shopping Cart" }, who);
    expect(changed.ok).toBe(false);
  });

  it.each([
    [{ date: "email" }, "orders.email isn't a time dimension"],
    [{ date: "shipped_at" }, "orders has no dimension named shipped_at"],
    [{ cube: "returns" }, "No file in model/cubes defines a cube named returns"],
    [
      { title: undefined, description: undefined, date: undefined, sources: undefined },
      "nothing to change",
    ],
  ])("refuses %j", async (change, why) => {
    const { repoDir, who } = await repoAs();
    const given = Object.fromEntries(
      Object.entries({ ...DETAILS, ...change }).filter(([, value]) => value !== undefined),
    );
    const changed = await runCommand("cube.change", given, who);
    expect(changed.ok).toBe(false);
    expect(text(changed)).toContain(why);
    expect(await ordersIn(repoDir)).toBe(DATED);
  });

  it("writes nothing when Cube can't run the cube as changed", async () => {
    const { repoDir, who } = await repoAs();
    const changed = await runCommand("cube.change", DETAILS, who);
    expect(text(changed)).toContain("Cube couldn't run orders, so nothing was changed.");
    expect(await ordersIn(repoDir)).toBe(DATED);
  });

  it("is for developers and the support account", async () => {
    const { who } = await repoAs("li@acme.com");
    expect(await runCommand("cube.change", DETAILS, who)).toEqual(
      failed(
        "forbidden",
        "cube.change needs the developer role or higher, or Dipper's support account.",
      ),
    );
  });

  it("writes nothing when the cube's file changes while Cube is checking it", async () => {
    const { repoDir, who } = await repoAs();
    const file = join(repoDir, "model", "cubes", "orders.yml");
    const edited = `${DATED}# Edited by hand while Cube ran.\n`;
    // Cube answers that the cube runs, and the file changes before the answer arrives.
    fake.replies.push(() => {
      writeFileSync(file, edited);
      return { annotation: { measures: {}, dimensions: {}, timeDimensions: {} }, data: [] };
    });
    const before = await logOf(repoDir);
    expect(await runCommand("cube.change", DETAILS, who)).toEqual(
      failed(
        "conflict",
        "The model changed while Cube was checking it, so nothing was changed. Try again.",
      ),
    );
    expect(await ordersIn(repoDir)).toBe(edited);
    expect(await logOf(repoDir)).toEqual(before);
  });

  it("keeps an icon written by hand that isn't an icon's name, and doesn't tell it as set", async () => {
    const { repoDir, who } = await repoAs();
    const file = join(repoDir, "model", "cubes", "orders.yml");
    await writeFile(file, `${DATED}    meta:\n      icon: Shopping Cart\n`);
    cubeRuns();
    expect(await runCommand("cube.change", { cube: "orders", title: "Orders" }, who)).toEqual({
      ok: true,
      result: { name: "orders", file: "model/cubes/orders.yml", title: "Orders" },
    });
    expect(await ordersIn(repoDir)).toContain("      icon: Shopping Cart\n");
  });
});
