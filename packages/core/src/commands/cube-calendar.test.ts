// A cube's join to the calendar cube, which follows its date: cube.change and draft.publish write
// it, with the calendar cube where the model lacks it, and cube.join.add and cube.join.remove
// leave it alone. Over a made-up client repo and a fake Cube.
import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { Context } from "../command.ts";
import { CALENDAR_FILE, calendarCubeText } from "../cubes/calendar-file.ts";
import { git } from "../repo/git.ts";
import { runCommand } from "../registry.ts";
import { logOf } from "./client-repo.ts";
import { cubeAnswers, REFUNDS, repoWithMarts } from "../test/cube-repo.ts";
import { fakeCube } from "../test/fake-cube.ts";
import { authorIn, ORDERS, ordersIn, resetCube } from "../test/metric-repo.ts";

/** The orders cube with a key and a time dimension, which a date can name. */
const DATED = ORDERS.replace(
  "    access_policy:",
  "      - name: order_id\n        sql: order_id\n        type: number\n        primary_key: true\n      - name: ordered_at\n        sql: ordered_at\n        type: time\n    access_policy:",
);

const JOIN_SQL = `CAST(timezone('America/New_York', {CUBE}.ordered_at::TIMESTAMPTZ) AS DATE) =
          {calendar}.date_key`;

const CALENDAR_TEXT = calendarCubeText({ timezone: "America/New_York", warehouse: "duckdb" });

const SETUP = ["-c", "user.name=Setup", "-c", "user.email=setup@acme.com"];

const fake = fakeCube((cube) => {
  resetCube(cube);
  cube.members
    .get("everyone")
    ?.push({ name: "orders.ordered_at", kind: "dimension", type: "time" });
});

/** Cube, once it can run the cube's first metric. */
function cubeRuns(): void {
  fake.replies.push({
    annotation: { measures: {}, dimensions: {}, timeDimensions: {} },
    data: [{ "orders.count": 1 }],
  });
}

async function commitAll(repoDir: string, message: string): Promise<void> {
  await git(repoDir, ["add", "."]);
  await git(repoDir, [...SETUP, "commit", "--quiet", `--message=${message}`]);
}

/** Omar, a developer, in a repo whose orders cube has a time dimension and no date. */
async function undated(): Promise<{ repoDir: string; who: Context }> {
  const repoDir = await repoWithMarts();
  await writeFile(join(repoDir, "model", "cubes", "orders.yml"), DATED);
  await commitAll(repoDir, "Add ordered_at");
  return { repoDir, who: authorIn(fake, "omar@acme.com", repoDir) };
}

/** The same, once cube.change has set the cube's date. */
async function dated(): Promise<{ repoDir: string; who: Context }> {
  const made = await undated();
  cubeRuns();
  await expect(
    runCommand("cube.change", { cube: "orders", date: "ordered_at" }, made.who),
  ).resolves.toMatchObject({ ok: true });
  fake.queries.length = 0;
  return made;
}

const calendarIn = async (repoDir: string): Promise<string> =>
  readFile(join(repoDir, CALENDAR_FILE), "utf8");

describe("cube.change with a date", () => {
  it("writes the join, and the calendar cube in the same commit where the model lacks it", async () => {
    const { repoDir, who } = await undated();
    expect(existsSync(join(repoDir, CALENDAR_FILE))).toBe(false);
    cubeRuns();
    await expect(
      runCommand("cube.change", { cube: "orders", date: "ordered_at" }, who),
    ).resolves.toEqual({
      ok: true,
      result: {
        name: "orders",
        file: "model/cubes/orders.yml",
        date: "ordered_at",
        calendar: "Joined to the calendar cube on ordered_at.",
      },
    });
    const orders = await ordersIn(repoDir);
    expect(orders).toContain(`      - name: calendar\n        sql: ${JOIN_SQL}\n`);
    expect(orders).not.toContain("{calendar.date_key}");
    await expect(calendarIn(repoDir)).resolves.toBe(CALENDAR_TEXT);
    expect((await logOf(repoDir))[0]).toBe(
      'omar@acme.com: Change cube "orders", with the calendar cube',
    );
    await expect(git(repoDir, ["status", "--porcelain"])).resolves.toBe("");
    // Cube ran the cube across the join before anything was written.
    expect(JSON.stringify(fake.queries)).toContain("calendar.is_weekend");
  });

  it("leaves the calendar cube the model has, and says nothing of it in the commit", async () => {
    const { repoDir, who } = await dated();
    const before = await ordersIn(repoDir);
    cubeRuns();
    await expect(
      runCommand("cube.change", { cube: "orders", title: "Orders", date: "ordered_at" }, who),
    ).resolves.toMatchObject({ ok: true });
    expect((await logOf(repoDir))[0]).toBe('omar@acme.com: Change cube "Orders"');
    await expect(ordersIn(repoDir)).resolves.toBe(
      before.replace("  - name: orders\n", "  - name: orders\n    title: Orders\n"),
    );
  });

  it("rewrites a stale join when the date is given again", async () => {
    const { repoDir, who } = await dated();
    const right = await ordersIn(repoDir);
    const stale = right.replace(JOIN_SQL, '"{CUBE}.ordered_at = {calendar.date_key}"');
    expect(stale).not.toBe(right);
    await writeFile(join(repoDir, "model", "cubes", "orders.yml"), stale);
    await commitAll(repoDir, "Break the join");
    cubeRuns();
    await expect(
      runCommand("cube.change", { cube: "orders", date: "ordered_at" }, who),
    ).resolves.toMatchObject({ ok: true });
    const repaired = await ordersIn(repoDir);
    expect(repaired).toContain(JOIN_SQL);
    expect(repaired).not.toContain("{calendar.date_key}");
  });

  it("adds a join the cube lacks when the date it has is given again", async () => {
    const { repoDir, who } = await undated();
    await writeFile(
      join(repoDir, "model", "cubes", "orders.yml"),
      `${DATED}    meta:\n      date: ordered_at\n`,
    );
    await commitAll(repoDir, "Date by hand");
    cubeRuns();
    await expect(
      runCommand("cube.change", { cube: "orders", date: "ordered_at" }, who),
    ).resolves.toMatchObject({
      ok: true,
      result: { calendar: "Joined to the calendar cube on ordered_at." },
    });
    await expect(ordersIn(repoDir)).resolves.toContain(JOIN_SQL);
  });

  it("writes no join for a cube with no key, and says why", async () => {
    const { repoDir, who } = await undated();
    const keyless = DATED.replace(
      "      - name: order_id\n        sql: order_id\n        type: number\n        primary_key: true\n",
      "",
    );
    await writeFile(join(repoDir, "model", "cubes", "orders.yml"), keyless);
    await commitAll(repoDir, "Take the key off");
    cubeRuns();
    await expect(
      runCommand("cube.change", { cube: "orders", date: "ordered_at" }, who),
    ).resolves.toMatchObject({
      ok: true,
      result: {
        date: "ordered_at",
        calendar:
          "orders has no key, which Cube needs on a cube with a join, so Dipper wrote no join to the calendar cube. Give it a key with cube.change and primary_key, then give its date again.",
      },
    });
    await expect(ordersIn(repoDir)).resolves.toBe(`${keyless}    meta:\n      date: ordered_at\n`);
    expect(existsSync(join(repoDir, CALENDAR_FILE))).toBe(false);
    expect(JSON.stringify(fake.queries)).not.toContain("calendar.");
  });

  it("takes the join off with the date", async () => {
    const { repoDir, who } = await dated();
    cubeRuns();
    await expect(runCommand("cube.change", { cube: "orders", date: null }, who)).resolves.toEqual({
      ok: true,
      result: { name: "orders", file: "model/cubes/orders.yml" },
    });
    await expect(ordersIn(repoDir)).resolves.toBe(DATED);
    // The calendar cube stays for the next cube.
    await expect(calendarIn(repoDir)).resolves.toBe(CALENDAR_TEXT);
  });

  it("lets an app's calendar join change dates but not disappear", async () => {
    const { repoDir, who } = await dated();
    const app = join(repoDir, "apps", "sales", "app.yaml");
    await writeFile(
      app,
      (await readFile(app, "utf8")).replace(
        "  totals:",
        "  weekdays: { measures: [orders.count], dimensions: [calendar.day_of_week] }\n  totals:",
      ),
    );
    const before = (await ordersIn(repoDir)).replace(
      "    dimensions:",
      "    dimensions:\n      - { name: shipped_at, sql: shipped_at, type: time }",
    );
    await writeFile(join(repoDir, "model", "cubes", "orders.yml"), before);
    await commitAll(repoDir, "Count orders by weekday and add a shipping date");
    cubeRuns();
    const removal = await runCommand("cube.change", { cube: "orders", date: null }, who);
    expect(removal).toMatchObject({ ok: false, error: { code: "conflict" } });
    expect(!removal.ok && removal.error.message).toContain("the app sales");
    await expect(ordersIn(repoDir)).resolves.toBe(before);
    fake.members
      .get("everyone")
      ?.push({ name: "orders.shipped_at", kind: "dimension", type: "time" });
    await expect(
      runCommand("cube.change", { cube: "orders", date: "shipped_at" }, who),
    ).resolves.toMatchObject({ ok: true });
    await expect(ordersIn(repoDir)).resolves.toContain(
      JOIN_SQL.replace("ordered_at", "shipped_at"),
    );
  });

  it("keeps the date and the join while a view reads the cube through the calendar", async () => {
    const { repoDir, who } = await dated();
    await mkdir(join(repoDir, "model", "views"), { recursive: true });
    await writeFile(
      join(repoDir, "model", "views", "orders_by_weekday.yml"),
      `views:
  - name: orders_by_weekday
    meta: { made_in_dipper: true }
    cubes:
      - { join_path: orders, includes: [count] }
      - { join_path: orders.calendar, includes: [day_of_week] }
    access_policy: [{ group: everyone, member_level: { includes: [count, day_of_week] } }]
`,
    );
    await commitAll(repoDir, "Add a view");
    const before = await ordersIn(repoDir);
    cubeRuns();
    await expect(
      runCommand("cube.change", { cube: "orders", date: null }, who),
    ).resolves.toMatchObject({
      ok: false,
      error: {
        code: "conflict",
        message:
          "View orders_by_weekday: orders no longer joins calendar as many-to-one or one-to-one. Fix the affected views before making this change.",
      },
    });
    await expect(ordersIn(repoDir)).resolves.toBe(before);
  });
});

describe("draft.publish of a cube with a date", () => {
  it("writes the join into the cube's file, and the calendar cube beside it", async () => {
    const repoDir = await repoWithMarts();
    const omar = authorIn(fake, "omar@acme.com", repoDir);
    await expect(runCommand("cube.draft", REFUNDS, omar)).resolves.toMatchObject({ ok: true });
    cubeAnswers(fake, "finance", { "refunds.refund_count": 12, "refunds.refunded_amount": 340.5 });
    await expect(
      runCommand("draft.publish", { kind: "cube", name: "refunds" }, omar),
    ).resolves.toMatchObject({ ok: true });
    const refunds = await readFile(join(repoDir, "model", "cubes", "refunds.yml"), "utf8");
    expect(refunds).toContain("{CUBE}.refunded_at::TIMESTAMPTZ) AS DATE)");
    expect(refunds).toContain("{calendar}.date_key");
    await expect(calendarIn(repoDir)).resolves.toBe(CALENDAR_TEXT);
    await expect(git(repoDir, ["status", "--porcelain"])).resolves.toBe("");
  });
});

describe("cube.join.add and cube.join.remove", () => {
  const REFUSAL =
    "Dipper writes orders's join to the calendar cube itself, from the cube's date. Set the date with cube.change and date to add or rewrite the join, or give a null date to take it off.";

  it("leave the join to the calendar to the cube's date", async () => {
    const { repoDir, who } = await dated();
    const before = await ordersIn(repoDir);
    await expect(
      runCommand("cube.join.remove", { cube: "orders", to: "calendar" }, who),
    ).resolves.toEqual({ ok: false, error: { code: "conflict", message: REFUSAL } });
    cubeRuns();
    await expect(
      runCommand("cube.change", { cube: "orders", date: null }, who),
    ).resolves.toMatchObject({ ok: true });
    await expect(
      runCommand(
        "cube.join.add",
        { cube: "orders", to: "calendar", column: "ordered_at", to_column: "date_key" },
        who,
      ),
    ).resolves.toEqual({ ok: false, error: { code: "conflict", message: REFUSAL } });
    expect(before).toContain("name: calendar");
    await expect(ordersIn(repoDir)).resolves.toBe(DATED);
  });
});
