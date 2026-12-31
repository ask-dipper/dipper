import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "bun:test";
import { verifyRenderToken } from "./apps/render-token.ts";
import { readConfig } from "./config.ts";
import { contextFor } from "./context.ts";
import { startFakeCube, type FakeCube } from "./cube/fake.ts";
import type { Queries, Sql } from "./db/sql.ts";
import { sqlEvents } from "./events/sql.ts";
import { sqlNotes } from "./notes/sql.ts";
import { runQuery } from "./query/run.ts";
import { copyOfRepo, fixtureRepo } from "./test/client-repo.ts";
import { testContext } from "./test/context.ts";

const MAYA = {
  email: "maya@acme.com",
  role: "editor" as const,
  groups: ["finance"],
  admin: true,
  support: false as const,
};

const COUNT_REPLY = {
  annotation: {
    measures: {
      "orders.count": { title: "Orders", shortTitle: "Orders", type: "number" },
    },
    dimensions: {},
    segments: {},
    timeDimensions: {},
  },
  data: [{ "orders.count": "42" }],
};

describe("contextFor with DIPPER_SIM_CLOCK_FILE", () => {
  it("shifts context.now() while keeping renderToken on real wall clock", async () => {
    const dir = mkdtempSync(join(tmpdir(), "dipper-sim-ctx-"));
    try {
      const clockFile = join(dir, "clock.txt");
      writeFileSync(clockFile, "2025-01-15T12:00:00Z");
      const repoDir = await copyOfRepo("acme-sim-clock", async () => fixtureRepo());
      const secret = "x".repeat(32);
      const config = readConfig({
        DIPPER_REPO: repoDir,
        DIPPER_CUBE_URL: "http://127.0.0.1:4000/cubejs-api/v1",
        DIPPER_CUBE_SECRET: "secret",
        DIPPER_WEB_URL: "http://127.0.0.1:5173",
        DIPPER_AUTH_SECRET: secret,
        DIPPER_AUTH_DATABASE_URL: "postgres://dipper:local@127.0.0.1:5432/dipper",
        DIPPER_POSTMARK_TOKEN: "test-token",
        DIPPER_EMAIL_FROM: "dipper@acme.com",
        DIPPER_SIM_CLOCK_FILE: clockFile,
      });

      const ctx = await contextFor(config, "maya@acme.com", { name: "web", via: "session" });
      expect(ctx.simulatedClock).toBe(true);
      expect(ctx.now().toISOString()).toBe("2025-01-15T12:00:00.000Z");

      const token = ctx.renderToken?.({ kind: "app", app: "sales" });
      expect(token).toBeDefined();
      expect(verifyRenderToken(secret, token ?? "")).toEqual({
        email: "maya@acme.com",
        scope: { kind: "app", app: "sales" },
      });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

function setupCube(fake: FakeCube): void {
  fake.members.set("finance", [
    { name: "orders.count", kind: "measure", type: "number" },
    { name: "orders.ordered_at", kind: "dimension", type: "time" },
  ]);
  fake.replies.push(
    () => COUNT_REPLY,
    () => COUNT_REPLY,
    () => COUNT_REPLY,
    () => COUNT_REPLY,
  );
}

describe("query.run relative dateRange resolution under simulatedClock", () => {
  let fake: FakeCube | undefined;

  afterEach(() => {
    fake?.close();
    fake = undefined;
  });

  it("resolves relative dateRange and compareDateRange against context.now() while preserving labels", async () => {
    fake = await startFakeCube();
    setupCube(fake);
    const repoDir = await copyOfRepo("acme-sim-clock", async () => fixtureRepo());
    const base = testContext({
      person: MAYA,
      repoDir,
      timezone: "America/New_York",
      weekStart: "monday",
      now: () => new Date("2026-04-15T14:00:00Z"),
      simulatedClock: true,
      cube: fake.cube,
    });

    await runQuery(
      {
        measures: ["orders.count"],
        timeDimensions: [{ dimension: "orders.ordered_at", dateRange: "last 7 days" }],
      },
      base,
      { asOf: null },
    );
    expect(fake.queries.at(-1)).toMatchObject({
      timeDimensions: [{ dimension: "orders.ordered_at", dateRange: ["2026-04-09", "2026-04-15"] }],
    });

    await runQuery(
      {
        measures: ["orders.count"],
        timeDimensions: [{ dimension: "orders.ordered_at", dateRange: "MTD" }],
      },
      base,
      { asOf: null },
    );
    expect(fake.queries.at(-1)).toMatchObject({
      timeDimensions: [{ dimension: "orders.ordered_at", dateRange: ["2026-04-01", "2026-04-15"] }],
    });

    const compared = await runQuery(
      {
        measures: ["orders.count"],
        timeDimensions: [
          { dimension: "orders.ordered_at", compareDateRange: ["this month", "last month"] },
        ],
      },
      base,
      { asOf: null },
    );
    expect(fake.queries.slice(-2)).toEqual([
      expect.objectContaining({
        timeDimensions: [
          { dimension: "orders.ordered_at", dateRange: ["2026-04-01", "2026-04-15"] },
        ],
      }),
      expect.objectContaining({
        timeDimensions: [
          { dimension: "orders.ordered_at", dateRange: ["2026-03-01", "2026-03-31"] },
        ],
      }),
    ]);
    expect(compared.result.rows.map((row) => row["compareDateRange"])).toEqual([
      "this month",
      "last month",
    ]);
  });

  it("leaves relative dateRange strings untouched when simulatedClock is not set", async () => {
    fake = await startFakeCube();
    setupCube(fake);
    const repoDir = await copyOfRepo("acme-sim-clock", async () => fixtureRepo());
    const base = testContext({
      person: MAYA,
      repoDir,
      now: () => new Date("2026-04-15T14:00:00Z"),
      cube: fake.cube,
    });

    await runQuery(
      {
        measures: ["orders.count"],
        timeDimensions: [{ dimension: "orders.ordered_at", dateRange: "last 7 days" }],
      },
      base,
      { asOf: null },
    );
    expect(fake.queries.at(-1)).toMatchObject({
      timeDimensions: [{ dimension: "orders.ordered_at", dateRange: "last 7 days" }],
    });
  });
});

describe("sqlNotes and sqlEvents timestamp parameter", () => {
  it("passes simulated now() into SQL instead of null when provided", async () => {
    const calls: { readonly sql: string; readonly params: readonly unknown[] }[] = [];
    const fakeTx: Queries = {
      query: async (sql, params = []) => {
        calls.push({ sql, params });
        if (sql.includes("RETURNING id")) {
          return Promise.resolve({ rows: [{ id: "00000000-0000-0000-0000-000000000001" }] });
        }
        if (sql.includes("AS at")) {
          return Promise.resolve({ rows: [{ at: "2026-04-15T14:00:00.000Z" }] });
        }
        return Promise.resolve({ rows: [] });
      },
    };
    const fakeSql: Sql = {
      query: fakeTx.query,
      transaction: async (run) => run(fakeTx),
    };
    const simNow = () => new Date("2026-04-15T14:00:00.000Z");

    const notes = sqlNotes(fakeSql, simNow);
    await notes.save("ws-1", {
      note: { id: "00000000-0000-0000-0000-000000000001", version: 0, subjects: [] },
      revision: {
        id: "00000000-0000-0000-0000-000000000002",
        person: "maya",
        email: "maya@acme.com",
        base: null,
        body: { title: "Port delay", text: "Supplier pushed jackets 2 wks" },
      },
    });
    const noteNowCall = calls.find((call) => call.sql.includes("COALESCE($3::timestamptz"));
    expect(noteNowCall?.params[2]).toBe("2026-04-15T14:00:00.000Z");

    calls.length = 0;
    const events = sqlEvents(fakeSql, simNow);
    const saved = await events.save({
      slug: "port-delay",
      version: 0,
      body: { title: "Port delay", type: "outage", dates: { start: "2026-04-15" } },
      reporter: { person: null, email: "maya@acme.com", at: "2026-04-15" },
      actor: { person: null, email: "maya@acme.com" },
      operation: null,
    });
    expect(saved?.actor.at).toBe("2026-04-15T14:00:00.000Z");
    const eventInsert = calls.find((call) =>
      call.sql.includes("INSERT INTO business_event_revision"),
    );
    expect(eventInsert?.params[12]).toBe("2026-04-15T14:00:00.000Z");
  });
});
