import { describe, expect, it } from "bun:test";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { findPerson } from "../access/access.ts";
import type { Context } from "../command.ts";
import { coverageReply } from "../cube/fake.ts";
import { runDueSummaries } from "../apps/summary-pass.ts";
import { runCommand } from "../registry.ts";
import { fakeCube } from "../test/fake-cube.ts";
import { memoryLedger } from "../usage/memory.ts";
import { ACCESS, clientRepo, fileIn, NOW } from "./client-repo.ts";

const app = `id: sales
title: Sales
owner: li@acme.com
access: { visibility: workspace }
inputs:
  market: { type: select, options: [US, UK] }
datasets:
  totals:
    measures: [orders.count, orders.cost]
    filters: [{ member: orders.market, operator: equals, values: [$market] }]
layout:
  - { id: orders, type: kpi, at: { x: 0, y: 0, w: 4, h: 8 }, dataset: totals, field: orders.count }
  - { id: cost, type: kpi, at: { x: 4, y: 0, w: 4, h: 8 }, dataset: totals, field: orders.cost }
  - id: highlights
    type: dynamic_summary
    at: { x: 0, y: 8, w: 12, h: 10 }
    prompt: How many orders?
    context: [orders]
`;
const cube = fakeCube((fake) => {
  fake.cubeMeta.clear();
  fake.members.set("finance", [
    { name: "orders.count", kind: "measure" },
    { name: "orders.cost", kind: "measure" },
    { name: "orders.market", kind: "dimension" },
  ]);
});
const rows = {
  annotation: {
    measures: {
      "orders.count": { title: "Orders", type: "number" },
      "orders.cost": { title: "Cost", type: "number" },
    },
    dimensions: {},
    timeDimensions: {},
  },
  data: [{ "orders.count": "123", "orders.cost": "4910" }],
};
const request = { app: "sales", component: "highlights" };
const usage = {
  costUsd: 0.1,
  inputTokens: 200,
  outputTokens: 20,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
};
const ready = { ok: true, result: { text: "**123 orders**", updatedAt: NOW } } as const;

async function setup(settings = "    refresh: { kind: manual }\n") {
  const repo = await clientRepo(false, app + settings);
  const ledger = memoryLedger();
  const calls: { prompt: string; data: string; images: readonly string[] }[] = [];
  const ctx: Context = {
    ...cube.as("sam@acme.com", repo),
    libraryDir: join(repo, "private"),
    surface: { name: "web", via: "session" },
    ledger,
    summaryWriter: {
      model: "example/fast",
      supportsImages: true,
      generate: async (input) => {
        calls.push(input);
        return Promise.resolve({ text: "**123 orders**", usage });
      },
    },
  };
  return { ctx, ledger, calls, repo };
}

async function withImages() {
  const { ctx, ...setupResult } = await setup("    screenshots: true\n");
  const access = ACCESS.replace(
    "role: viewer, groups: [finance]",
    "role: viewer, groups: [finance], scopes: [pii]",
  );
  await writeFile(join(setupResult.repo, "access.yaml"), access);
  return {
    ...setupResult,
    ctx: { ...ctx, person: findPerson(access, ctx.person.email), webUrl: "http://127.0.0.1:5173" },
  };
}

async function trendedKpi() {
  const test = await setup("");
  const { repo } = test;
  cube.members.get("finance")?.push({ name: "orders.ordered_at", kind: "dimension", type: "time" });
  await writeFile(
    join(repo, "apps/sales/app.yaml"),
    app
      .replace("  totals:", "  totals:\n    timeDimension: { dimension: orders.ordered_at }")
      .replace("field: orders.count }", "field: orders.count, sparkline: true }"),
  );
  return test;
}

const trend = (values: string[]) => ({
  annotation: {
    ...rows.annotation,
    timeDimensions: { "orders.ordered_at.month": { title: "Month", type: "time" } },
  },
  data: values.map((value, index) => ({
    "orders.ordered_at.month": new Date(Date.UTC(2010, index, 1)).toISOString().slice(0, -1),
    "orders.count": value,
  })),
});

describe("dynamic summaries", () => {
  it("reads only fields shown by selected cards, coalesces opens, and books the fast model once", async () => {
    const { ctx, calls, ledger, repo } = await setup();
    cube.replies.push(rows);
    const get = async () => runCommand("app.summary", request, ctx);
    expect(await Promise.all([get(), get()])).toEqual([ready, ready]);
    expect(await get()).toEqual(ready);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.prompt).toBe("How many orders?");
    expect(calls[0]?.data).toContain("123");
    expect(calls[0]?.data).not.toContain("4910");
    expect(calls[0]?.images).toEqual([]);
    expect(ledger.runs()).toMatchObject([
      { person: "sam@acme.com", model: "example/fast", ...usage },
    ]);
    expect(await fileIn(repo)).not.toContain("**123 orders**");
  });

  it("separates filter combinations, ignores overridden inputs, and invalidates a changed prompt", async () => {
    const { ctx, calls, repo } = await setup();
    const read = async (market: string) =>
      runCommand("app.summary", { ...request, inputs: { market } }, ctx);
    cube.replies.push(rows, rows, rows, rows);
    await read("US");
    await read("UK");
    await read("US");
    expect(calls).toHaveLength(2);
    const path = join(repo, "apps/sales/app.yaml");
    await writeFile(path, `${await fileIn(repo)}    fixed: { market: US }\n`);
    await read("UK");
    expect(calls.at(-1)?.data).toContain("US");
    const count = calls.length;
    await read("US");
    expect(calls).toHaveLength(count);
    await writeFile(path, (await fileIn(repo)).replace("How many orders?", "What changed?"));
    expect(await read("US")).toEqual(ready);
    expect(calls.at(-1)?.prompt).toBe("What changed?");
  });

  it("checks Cube access even on a cache hit and refuses access revoked during generation", async () => {
    const { ctx, repo } = await setup();
    cube.replies.push(rows, rows);
    expect(await runCommand("app.summary", request, ctx)).toEqual(ready);
    const denied = { ok: false, error: { code: "forbidden" } };
    expect(
      await runCommand("app.summary.get", request, {
        ...ctx,
        person: cube.as("ana@acme.com", repo).person,
      }),
    ).toMatchObject(denied);
    const changed = {
      ...ctx,
      summaryWriter: {
        model: "example/fast",
        supportsImages: false,
        generate: async () => {
          await writeFile(
            join(repo, "access.yaml"),
            ACCESS.replace("sam@acme.com", "new@acme.com"),
          );
          return { text: "New value", usage };
        },
      },
    };
    expect(await runCommand("app.summary", { ...request, refresh: true }, changed)).toMatchObject(
      denied,
    );
    cube.members.set("finance", []);
    expect(await runCommand("app.summary.get", request, ctx)).toMatchObject(denied);
  });

  it("refreshes only the owner's published default view in the background at the chosen time", async () => {
    const { ctx, ledger, calls, repo } = await setup(
      "    refresh: { kind: daily, time: '10:00' }\n",
    );
    const errors: unknown[] = [];
    const pass = async (at: string) =>
      runDueSummaries({
        repoDir: repo,
        weekStart: ctx.weekStart,
        contextOf: async (email) =>
          Promise.resolve({ ...ctx, person: cube.as(email, repo).person, now: () => new Date(at) }),
        report: (error) => errors.push(error),
      });
    cube.replies.push(rows, rows);
    await pass(NOW);
    await pass("2026-11-18T14:59:59Z");
    expect(calls).toHaveLength(1);
    // A viewer with exactly the same Cube permissions can reuse this result.
    expect(await runCommand("app.summary.get", request, ctx)).toEqual(ready);
    await pass("2026-11-18T15:00:00Z");
    await pass("2026-11-18T15:01:00Z");
    expect(ledger.runs().map((run) => run.person)).toEqual(["li@acme.com", "li@acme.com"]);
    await writeFile(join(repo, "apps/sales/app.yaml"), `${app}    refresh: { kind: manual }\n`);
    await pass("2026-11-19T15:01:00Z");
    expect(cube.queries).toHaveLength(2);
    expect(errors).toEqual([]);
  });

  it("uses Cube coverage, not repeated page views, to regenerate", async () => {
    const { ctx, calls } = await setup("");
    // The slowest source stays where it was. A newer batch on either source matters.
    cube.cubeMeta.set("orders", { sources: ["orders", "archive"] });
    const fresh = (day: string) =>
      coverageReply({ orders: `2026-11-${day}T00:00:00Z`, archive: "2026-11-15T00:00:00Z" });
    cube.replies.push(fresh("16"), rows, fresh("16"), fresh("17"), rows);
    for (let i = 0; i < 3; i++) {
      expect(await runCommand("app.summary", request, ctx)).toEqual(ready);
    }
    expect(calls).toHaveLength(2);
  });

  it("compares visible data when the app has no Cube coverage", async () => {
    const { ctx, calls } = await setup("");
    const open = async (at: string) =>
      runCommand("app.summary", request, { ...ctx, now: () => new Date(at) });
    cube.replies.push(rows, rows, {
      ...rows,
      data: [{ "orders.count": "88", "orders.cost": "4910" }],
    });
    await open(NOW);
    await open("2026-11-18T14:04:59Z");
    expect(cube.queries).toHaveLength(1);
    await open("2026-11-18T14:05:00Z");
    expect(calls).toHaveLength(1);
    await open("2026-11-18T14:10:00Z");
    expect(calls[1]?.data).toContain("88");
  });

  it("keeps the last good result on refresh failure and at the spending ceiling", async () => {
    const { ctx, calls } = await setup();
    cube.replies.push(rows, rows, rows);
    await runCommand("app.summary", request, ctx);
    const refresh = { ...request, refresh: true };
    const stale = {
      ...ready,
      result: { ...ready.result, problem: "This month's AI limit has been reached." },
    };
    expect(
      await runCommand("app.summary", refresh, {
        ...ctx,
        caps: { fairUseUsd: 0.05, ceilingUsd: 0.1 },
      }),
    ).toMatchObject(stale);
    expect(calls).toHaveLength(1);
    const broken = {
      ...ctx,
      summaryWriter: {
        model: "example/fast",
        supportsImages: false,
        generate: async () => Promise.reject(new Error("private provider details")),
      },
    };
    const response = await runCommand("app.summary", refresh, broken);
    expect(response).toMatchObject(ready);
    expect(response).toHaveProperty("result.problem", "The summary couldn't refresh. Try again.");
    expect(JSON.stringify(response)).not.toContain("private provider details");
    // Reopening a manual summary after a failure doesn't spend money on a retry.
    cube.replies.push(rows);
    const tomorrow = { ...ctx, now: () => new Date("2026-11-19T14:00:00Z") };
    expect(await runCommand("app.summary", request, tomorrow)).toEqual(response);
    expect(calls).toHaveLength(1);
  });

  it("doesn't send unmasked screenshots without contact access", async () => {
    const { ctx, calls } = await setup("    screenshots: true\n");
    cube.replies.push({
      ...rows,
      annotation: {
        ...rows.annotation,
        measures: { "orders.count": { title: "Ask someone@example.com", type: "number" } },
      },
    });
    const response = await runCommand("app.summary", request, {
      ...ctx,
      webUrl: "http://localhost:5173",
      capture: async () => Promise.resolve(Buffer.from("someone@example.com")),
    });
    expect(response).toEqual(ready);
    expect(calls[0]?.data).not.toContain("someone@example.com");
    expect(calls[0]?.images).toEqual([]);
  });

  it("skips capture for a text-only model and uses rows when Chromium fails", async () => {
    const { ctx, calls } = await withImages();
    cube.replies.push(rows, rows);
    let attempts = 0;
    const capture = async () => {
      attempts++;
      return Promise.reject(new Error("Chromium is missing"));
    };
    const summaryWriter = ctx.summaryWriter;
    if (!summaryWriter) {
      throw new Error("Expected a writer");
    }
    expect(
      await runCommand("app.summary", request, {
        ...ctx,
        capture,
        summaryWriter: { ...summaryWriter, supportsImages: false },
      }),
    ).toEqual(ready);
    expect(attempts).toBe(0);
    expect(
      await runCommand("app.summary", { ...request, refresh: true }, { ...ctx, capture }),
    ).toEqual(ready);
    expect(attempts).toBe(1);
    expect(calls[1]).toMatchObject({ images: [] });
    expect(calls[1]?.data).toContain("123");
  });

  it("rechecks the spending ceiling after screenshot capture", async () => {
    const { ctx, calls, ledger } = await withImages();
    cube.replies.push(rows);
    const capture = async () => {
      await ledger.add({
        ...usage,
        person: ctx.person.email,
        surface: "chat",
        conversation: "separate",
        month: "2026-11",
        at: NOW,
        model: "test/chat",
      });
      return Buffer.from("image");
    };
    const response = await runCommand("app.summary", request, {
      ...ctx,
      capture,
      caps: { fairUseUsd: 0.05, ceilingUsd: 0.1 },
    });
    expect(response).toHaveProperty("result.problem", "This month's AI limit has been reached.");
    expect(calls).toHaveLength(0);
  });

  it("does not generate or cache a failure for a browser that leaves during capture", async () => {
    const { ctx, calls } = await withImages();
    cube.replies.push(rows, rows);
    const stop = new AbortController();
    const capture = async () => {
      stop.abort();
      return Promise.resolve(Buffer.from("image"));
    };
    await runCommand("app.summary", request, { ...ctx, capture, signal: stop.signal });
    expect(calls).toHaveLength(0);
    expect(await runCommand("app.summary", request, { ...ctx, capture })).toEqual(ready);
    expect(calls).toHaveLength(1);
  });

  it("charges simultaneous forced refreshes for the same view only once", async () => {
    const { ctx, calls } = await setup();
    cube.replies.push(rows, rows);
    const retry = async () => runCommand("app.summary", { ...request, refresh: true }, ctx);
    expect(await Promise.all([retry(), retry()])).toEqual([ready, ready]);
    expect(calls).toHaveLength(1);
  });

  it("refreshes a KPI when its plotted points change without a change to the total", async () => {
    const { ctx, calls } = await trendedKpi();
    cube.replies.push(rows, trend(["40", "83"]), rows, trend(["83", "40"]));
    expect(await runCommand("app.summary", request, ctx)).toEqual(ready);
    await runCommand("app.summary", request, {
      ...ctx,
      now: () => new Date("2026-11-18T14:05:00Z"),
    });
    expect(calls[0]?.data).toContain("40");
    expect(calls[1]?.data).toContain("83");
    expect(calls[1]?.data).not.toEqual(calls[0]?.data);
  });

  it("shares a paid failure with waiting refreshes, not a new retry", async () => {
    const { ctx, ledger } = await setup();
    cube.replies.push(rows, rows, rows);
    const failed = {
      ...ctx,
      summaryWriter: {
        model: "example/fast",
        supportsImages: false,
        generate: async () => Promise.resolve({ text: "", usage }),
      },
    };
    const refresh = async () => runCommand("app.summary", { ...request, refresh: true }, failed);
    const [first, second] = await Promise.all([refresh(), refresh()]);
    expect(first).toHaveProperty("result.problem");
    expect(second).toEqual(first);
    expect(ledger.runs()).toHaveLength(1);
    await refresh();
    expect(ledger.runs()).toHaveLength(2);
  });

  it("retries a missing trend even without a new publication and keeps the scalar", async () => {
    const { ctx, calls } = await trendedKpi();
    cube.cubeMeta.set("orders", { sources: ["orders"] });
    const fresh = coverageReply({ orders: "2026-11-16T00:00:00Z" });
    cube.replies.push(
      fresh,
      rows,
      { error: "Temporary error loading trend" },
      fresh,
      rows,
      trend(["40", "83"]),
    );
    expect(await runCommand("app.summary", request, ctx)).toEqual(ready);
    expect(calls[0]?.data).toContain("123");
    expect(calls[0]?.data).not.toContain("Temporary error");
    await runCommand("app.summary", request, {
      ...ctx,
      now: () => new Date("2026-11-18T14:05:00Z"),
    });
    expect(calls[1]?.data).toContain("83");
  });

  it("tracks plotted values beyond the bounded sample sent to the writer", async () => {
    const { ctx, calls } = await trendedKpi();
    const first = Array.from({ length: 200 }, () => "0");
    cube.replies.push(rows, trend([...first, "40", "83"]), rows, trend([...first, "83", "40"]));
    expect(await runCommand("app.summary", request, ctx)).toEqual(ready);
    await runCommand("app.summary", request, {
      ...ctx,
      now: () => new Date("2026-11-18T14:05:00Z"),
    });
    expect(calls).toHaveLength(2);
    expect(calls[1]?.data).toContain('"truncated":true');
    expect(calls[1]?.data).toEqual(calls[0]?.data);
  });

  it("captures only selected components as the viewer and never generates inside a render", async () => {
    const { ctx, calls } = await withImages();
    const render: Context = { ...ctx, surface: { name: "web", via: "render" } };
    expect(await runCommand("app.summary.get", request, render)).toEqual({
      ok: true,
      result: { text: null, updatedAt: null },
    });
    expect(await runCommand("app.summary", request, render)).toMatchObject({ ok: false });
    expect(calls).toHaveLength(0);
    cube.replies.push(rows);
    const captures: string[] = [];
    const response = await runCommand(
      "app.summary",
      { ...request, inputs: { market: "UK" } },
      {
        ...ctx,
        webUrl: "http://127.0.0.1:5173",
        capture: async ({ url, component }) => {
          captures.push(`${url}#${component ?? ""}`);
          return Promise.resolve(Buffer.from("image"));
        },
      },
    );
    expect(response).toEqual(ready);
    expect(captures).toHaveLength(1);
    expect(captures[0]).toContain("market=UK");
    expect(captures[0]).toContain("as=sam%40acme.com");
    expect(captures[0]).toContain("summaryCapture=1");
    expect(captures[0]).toEndWith("#orders");
    expect(calls[0]?.images).toEqual([Buffer.from("image").toString("base64")]);
    expect(
      await runCommand("app.summary.get", { ...request, inputs: { market: "UK" } }, render),
    ).toEqual(ready);
  });
});
