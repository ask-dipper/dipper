// draft.preview and draft.publish of a cube over a made-up client repo with a small dbt project and a fake
// Cube.
import { existsSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { runCommand } from "../registry.ts";
import { failed, logOf } from "./client-repo.ts";
import { cubeAnswers, EVENTS, REFUNDS, repoWithMarts } from "../test/cube-repo.ts";
import { fakeCube } from "../test/fake-cube.ts";
import { authorIn, resetCube } from "../test/metric-repo.ts";

const fake = fakeCube(resetCube);

const fileOf = (repoDir: string, name: string): string =>
  join(repoDir, "model", "cubes", `${name}.yml`);

const NUMBERS = { "refunds.refund_count": 12, "refunds.refunded_amount": 340.5 };

describe("draft.publish of a cube", () => {
  it("writes the cube's file once Cube has run its metrics, commits as the person, and drops the draft", async () => {
    const repoDir = await repoWithMarts();
    const omar = authorIn(fake, "omar@acme.com", repoDir);
    const drafted = await runCommand("cube.draft", REFUNDS, omar);
    cubeAnswers(fake, "finance", NUMBERS);
    const published = await runCommand(
      "draft.publish",
      { kind: "cube", name: "refunds", version: 1 },
      omar,
    );
    expect(published).toMatchObject({
      ok: true,
      result: { name: "refunds", file: "model/cubes/refunds.yml", key: { tested: true } },
    });
    const text = await readFile(fileOf(repoDir, "refunds"), "utf8");
    expect(drafted).toMatchObject({ result: { definition: text } });
    await expect(logOf(repoDir)).resolves.toEqual([
      'omar@acme.com: Add cube "Refunds", with the calendar cube',
      "setup@acme.com: Add marts",
      "setup@acme.com: Add model",
      "setup@acme.com: Start",
    ]);
    // Cube ran every metric at once, from the draft.
    expect(fake.queries).toEqual([
      {
        measures: ["refunds.refund_count", "refunds.refunded_amount"],
        dimensions: ["calendar.is_weekend"],
        limit: 1,
        timezone: "America/New_York",
      },
    ]);
    await expect(runCommand("draft.list", { kind: "cube" }, omar)).resolves.toEqual({
      ok: true,
      result: [],
    });
  });

  it("then takes a new metric from metric.draft, like any cube", async () => {
    const repoDir = await repoWithMarts();
    const omar = authorIn(fake, "omar@acme.com", repoDir);
    await runCommand("cube.draft", REFUNDS, omar);
    cubeAnswers(fake, "finance", NUMBERS);
    await runCommand("draft.publish", { kind: "cube", name: "refunds" }, omar);
    const big = {
      cube: "refunds",
      title: "Big refunds",
      description: "Refunds over $100.",
      type: "count",
      filter: "amount > 100",
      format: "number",
      better: "lower",
    };
    await expect(runCommand("metric.draft", big, omar)).resolves.toMatchObject({
      ok: true,
      result: { name: "refunds.big_refunds", visibleTo: ["finance"] },
    });
  });

  it("publishes a cube of dimensions only, once Cube has run its dimensions", async () => {
    const repoDir = await repoWithMarts();
    const omar = authorIn(fake, "omar@acme.com", repoDir);
    const reasons = { ...REFUNDS, name: "refund_reasons", metrics: [] };
    await expect(runCommand("cube.draft", reasons, omar)).resolves.toMatchObject({ ok: true });
    const dimensions = ["refund_reasons.refunded_at", "refund_reasons.reason"];
    fake.members.set("finance", [
      ...(fake.members.get("finance") ?? []),
      ...dimensions.map((name) => ({ name, kind: "dimension" as const })),
    ]);
    fake.replies.push({
      annotation: { measures: {}, dimensions: {}, timeDimensions: {} },
      data: [],
    });
    await expect(
      runCommand("draft.publish", { kind: "cube", name: "refund_reasons" }, omar),
    ).resolves.toMatchObject({ ok: true, result: { name: "refund_reasons" } });
    expect(fake.queries).toEqual([
      {
        // The calendar's field has Cube run the cube's join to it.
        dimensions: [...dimensions, "calendar.is_weekend"],
        limit: 1,
        timezone: "America/New_York",
      },
    ]);
    expect(existsSync(fileOf(repoDir, "refund_reasons"))).toBe(true);
  });

  it("publishes a cube with a join once Cube has run a query across it", async () => {
    const repoDir = await repoWithMarts();
    await writeFile(
      join(repoDir, "model", "cubes", "order_keys.yml"),
      `cubes:
  - name: order_keys
    sql_table: lake.marts.fct_orders
    measures:
      - { name: count, type: count }
    dimensions:
      - { name: order_id, sql: order_id, type: number, primary_key: true, public: true }
`,
    );
    const omar = authorIn(fake, "omar@acme.com", repoDir);
    const joined = {
      ...REFUNDS,
      joins: [{ to: "order_keys", column: "order_id", to_column: "order_id" }],
    };
    await expect(runCommand("cube.draft", joined, omar)).resolves.toMatchObject({ ok: true });
    cubeAnswers(fake, "finance", { "refunds.refund_count": 1, "order_keys.count": 1 });
    cubeAnswers(fake, "finance", NUMBERS);
    await expect(
      runCommand("draft.publish", { kind: "cube", name: "refunds" }, omar),
    ).resolves.toMatchObject({ ok: true });
    expect(fake.queries).toEqual([
      {
        measures: ["refunds.refund_count", "order_keys.count"],
        limit: 1,
        timezone: "America/New_York",
      },
      {
        measures: ["refunds.refund_count", "refunds.refunded_amount"],
        dimensions: ["calendar.is_weekend"],
        limit: 1,
        timezone: "America/New_York",
      },
    ]);
    const text = await readFile(fileOf(repoDir, "refunds"), "utf8");
    expect(text).toContain("relationship: many_to_one");
  });

  it("refuses a cube with no metric and no dimension", async () => {
    const repoDir = await repoWithMarts();
    const omar = authorIn(fake, "omar@acme.com", repoDir);
    await expect(runCommand("cube.draft", { ...EVENTS, metrics: [] }, omar)).resolves.toEqual(
      failed("invalid_input", "A cube needs at least one metric or dimension."),
    );
  });

  it("writes nothing when Cube can't run a metric, and keeps the draft", async () => {
    const repoDir = await repoWithMarts();
    const omar = authorIn(fake, "omar@acme.com", repoDir);
    await runCommand("cube.draft", REFUNDS, omar);
    const refused = await runCommand("draft.publish", { kind: "cube", name: "refunds" }, omar);
    expect(refused).toMatchObject({ ok: false });
    expect(JSON.stringify(refused)).toContain(
      "Cube couldn't run refunds.refund_count, refunds.refunded_amount, so nothing was published.",
    );
    expect(existsSync(fileOf(repoDir, "refunds"))).toBe(false);
    await expect(
      runCommand("draft.get", { kind: "cube", name: "refunds" }, omar),
    ).resolves.toMatchObject({
      ok: true,
      result: { version: 1 },
    });
  });

  it("refuses a draft that changed since the version named", async () => {
    const repoDir = await repoWithMarts();
    const omar = authorIn(fake, "omar@acme.com", repoDir);
    await runCommand("cube.draft", REFUNDS, omar);
    await runCommand("cube.draft", { ...REFUNDS, description: "Each refund." }, omar);
    await expect(
      runCommand("draft.publish", { kind: "cube", name: "refunds", version: 1 }, omar),
    ).resolves.toEqual(
      failed(
        "conflict",
        "The draft of refunds changed since you read it. Read it again with draft.get, then use that version.",
      ),
    );
  });

  it("counts a key dbt doesn't test, and refuses one that repeats", async () => {
    const repoDir = await repoWithMarts();
    const omar = authorIn(fake, "omar@acme.com", repoDir);
    await runCommand("cube.draft", EVENTS, omar);
    cubeAnswers(fake, "everyone", { "events.dipper_rows": 10, "events.dipper_keys": 9 });
    await expect(
      runCommand("draft.publish", { kind: "cube", name: "events" }, omar),
    ).resolves.toEqual(
      failed(
        "invalid_input",
        "event_id isn't different on every row of fct_events: its 10 rows hold 9 values. Nothing was published. Pick another key with primary_key.",
      ),
    );
    expect(existsSync(fileOf(repoDir, "events"))).toBe(false);
    cubeAnswers(fake, "everyone", { "events.dipper_rows": 10, "events.dipper_keys": 10 });
    cubeAnswers(fake, "everyone", { "events.event_count": 10 });
    await expect(
      runCommand("draft.publish", { kind: "cube", name: "events" }, omar),
    ).resolves.toMatchObject({
      ok: true,
    });
    const text = await readFile(fileOf(repoDir, "events"), "utf8");
    // The counts Cube made of the key are never part of the cube.
    expect(text).not.toContain("dipper_rows");
    expect(text).toContain("primary_key: true");
  });
});

describe("draft.preview of a cube", () => {
  it("keeps a key that is also a shown dimension in the members Cube lists", async () => {
    const repoDir = await repoWithMarts();
    const omar = authorIn(fake, "omar@acme.com", repoDir);
    const dimensions = [{ column: "event_id", title: "Event", type: "number" }];
    const drafted = await runCommand("cube.draft", { ...EVENTS, dimensions }, omar);
    // Cube leaves a primary key out of its member list unless it is public.
    expect(JSON.stringify(drafted)).toContain("primary_key: true\\n        public: true");
  });

  it("shows the cube's file and its metrics' numbers to someone in its groups", async () => {
    const repoDir = await repoWithMarts();
    const omar = authorIn(fake, "omar@acme.com", repoDir);
    await runCommand("cube.draft", REFUNDS, omar);
    cubeAnswers(fake, "finance", NUMBERS);
    cubeAnswers(fake, "finance", NUMBERS);
    fake.members
      .get("finance")
      ?.push({ name: "refunds.refunded_at", kind: "dimension", type: "time" });
    const preview = await runCommand("draft.preview", { kind: "cube", name: "refunds" }, omar);
    expect(preview).toMatchObject({
      ok: true,
      result: {
        name: "refunds",
        title: "Refunds",
        mart: "fct_refunds",
        version: 1,
        days: { from: "2026-10-19", to: "2026-11-17" },
        months: { from: "2025-11-01", to: "2026-10-31" },
        total: { rows: [NUMBERS] },
      },
    });
    // Counted by the cube's own date, for the person's groups.
    expect(fake.queries).toContainEqual({
      measures: ["refunds.refund_count", "refunds.refunded_amount"],
      timeDimensions: [
        { dimension: "refunds.refunded_at", dateRange: ["2026-10-19", "2026-11-17"] },
      ],
      timezone: "America/New_York",
      limit: 10001,
    });
    expect(existsSync(fileOf(repoDir, "refunds"))).toBe(false);
  });

  it("shows no numbers to someone in none of the cube's groups", async () => {
    const repoDir = await repoWithMarts();
    // Nia is in no group but everyone. She builds here as a developer.
    const listed = authorIn(fake, "nia@acme.com", repoDir);
    const nia = { ...listed, person: { ...listed.person, role: "developer" as const } };
    await runCommand("cube.draft", REFUNDS, nia);
    await expect(
      runCommand("draft.preview", { kind: "cube", name: "refunds" }, nia),
    ).resolves.toMatchObject({
      ok: true,
      result: {
        hidden:
          "You can't see this cube's numbers. It would be for finance, and you aren't in that group.",
        total: null,
        byMonth: null,
      },
    });
    expect(fake.queries).toEqual([]);
  });

  it("shows the count of a key dbt doesn't test", async () => {
    const repoDir = await repoWithMarts();
    const omar = authorIn(fake, "omar@acme.com", repoDir);
    await runCommand("cube.draft", EVENTS, omar);
    cubeAnswers(fake, "everyone", { "events.dipper_rows": 10, "events.dipper_keys": 9 });
    cubeAnswers(fake, "everyone", { "events.event_count": 10 });
    await expect(
      runCommand("draft.preview", { kind: "cube", name: "events" }, omar),
    ).resolves.toMatchObject({
      ok: true,
      result: { key: { column: "event_id", tested: false }, keyCount: { rows: 10, keys: 9 } },
    });
  });
});
