// view.open over the fixture client's apps, with a fake Cube for the metrics.
import { fileURLToPath } from "node:url";
import { beforeAll, describe, expect, it } from "bun:test";
import { findPerson } from "../access/access.ts";
import { readAccessFile } from "../access/file.ts";
import type { Context } from "../command.ts";
import { runCommand } from "../registry.ts";
import { fakeCube } from "../test/fake-cube.ts";
import { TOP_PAGES } from "../web/view.ts";

const repoDir = fileURLToPath(new URL("../../../../fixtures/client", import.meta.url));
const fake = fakeCube();
let access: string;

beforeAll(async () => {
  access = await readAccessFile(repoDir);
  fake.members.set("everyone", [
    {
      name: "sales.net_revenue",
      kind: "measure",
      title: "Sales Net revenue",
      shortTitle: "Net revenue",
    },
  ]);
  fake.members.set("finance", [
    {
      name: "margins.cost_of_goods_sold",
      kind: "measure",
      title: "Margins Cost of goods sold",
      shortTitle: "Cost of goods sold",
    },
  ]);
});

const as = (email: string, pagesUrl?: string): Context => ({
  person: findPerson(access, email),
  cube: fake.cube,
  timezone: "America/New_York",
  weekStart: "monday",
  repoDir,
  now: () => new Date("2026-11-18T14:00:00Z"),
  surface: { name: "cli" },
  ...(pagesUrl === undefined ? {} : { pagesUrl }),
});

async function open(input: Record<string, unknown>, context = as("sam@acme.com")) {
  return runCommand("view.open", input, context);
}

describe("view.open", () => {
  it("opens Context directly and rejects the retired catalogue page", async () => {
    expect(await open({ page: "context" })).toMatchObject({
      ok: true,
      result: { path: "/context" },
    });
    expect(await open({ page: "discover" })).toMatchObject({
      ok: false,
      error: { code: "invalid_input" },
    });
  });

  it("opens an app with input values in its address, and a full link where Dipper knows it", async () => {
    const inputs = { channel: "web", range: { operator: "in_current", unit: "quarter" } };
    const search = new URLSearchParams({ range: JSON.stringify(inputs.range), channel: "web" });
    const path = `/apps/weekly-sales?${search.toString()}`;
    expect(
      await open({ page: "app", app: "weekly-sales", inputs }, as("sam@acme.com", "http://x.test")),
    ).toEqual({
      ok: true,
      result: {
        title: "Weekly sales",
        path,
        url: `http://x.test${path}`,
        app: "weekly-sales",
        inputs,
      },
    });
  });

  it("answers not_found for an app the person can't see, like a missing one", async () => {
    expect(await open({ page: "app", app: "margins" })).toMatchObject({
      ok: false,
      error: { code: "not_found" },
    });
  });

  it("refuses an input the app doesn't have, or a value it can't take", async () => {
    for (const inputs of [{ region: "West" }, { channel: "phone" }]) {
      expect(await open({ page: "app", app: "weekly-sales", inputs })).toMatchObject({
        ok: false,
        error: { code: "invalid_input" },
      });
    }
  });

  it("opens the Apps page with a search", async () => {
    expect(await open({ page: "apps", search: "weekly sales" })).toMatchObject({
      ok: true,
      result: { title: 'Apps matching "weekly sales"', path: "/apps?q=weekly+sales" },
    });
  });

  it("opens a metric the person's groups can query, and no other", async () => {
    expect(await open({ page: "metrics", metric: "sales.net_revenue" })).toMatchObject({
      ok: true,
      result: { title: "Net revenue", path: "/metrics#sales.net_revenue" },
    });
    expect(await open({ page: "metrics", metric: "margins.cost_of_goods_sold" })).toMatchObject({
      ok: false,
      error: { code: "not_found" },
    });
  });

  it("opens every top-level page with its title and path, with no link it can't make", async () => {
    const pages = await Promise.all(TOP_PAGES.map(async ({ id }) => open({ page: id })));
    expect(pages.map((page) => (page.ok ? page.result : page.error))).toEqual(
      TOP_PAGES.map(({ title, path }) => ({ title, path })),
    );
  });

  it("refuses details that belong to another page", async () => {
    for (const input of [
      { page: "app" },
      { page: "apps", app: "weekly-sales" },
      { page: "home", metric: "sales.net_revenue" },
    ]) {
      expect(await open(input)).toMatchObject({ ok: false, error: { code: "invalid_input" } });
    }
  });
});

describe("view.set", () => {
  const set = async (input: unknown) => runCommand("view.set", input, as("sam@acme.com"));

  it("answers with the mode the chat then shows", async () => {
    expect(await set({ mode: "dark" })).toEqual({ ok: true, result: { mode: "dark" } });
  });

  it("answers with the accent the chat then shows", async () => {
    expect(await set({ accent: "ocean" })).toEqual({ ok: true, result: { accent: "ocean" } });
  });

  it("sets the mode and the accent in one call", async () => {
    expect(await set({ mode: "system", accent: "grape" })).toEqual({
      ok: true,
      result: { mode: "system", accent: "grape" },
    });
  });

  it("refuses a mode that isn't light, dark, or system", async () => {
    expect(await set({ mode: "dim" })).toMatchObject({
      ok: false,
      error: { code: "invalid_input" },
    });
  });

  it("refuses an accent that isn't a preset", async () => {
    expect(await set({ accent: "#ff0000" })).toMatchObject({
      ok: false,
      error: { code: "invalid_input" },
    });
  });

  it("refuses an input that chooses nothing", async () => {
    expect(await set({})).toMatchObject({ ok: false, error: { code: "invalid_input" } });
  });
});
