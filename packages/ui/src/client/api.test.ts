import type { DatasetResult, ThemeResult } from "@dipper/core/browser";
import { beforeEach, afterEach, describe, expect, it, vi } from "bun:test";
import { rejectionOf } from "../../../../scripts/test/rejection.ts";
import { stubGlobal } from "../../../../scripts/test/stubs.ts";
import { ApiError, api as pageApi, callRoute } from "./api.ts";
import { appSummary, draftView } from "../../test/client/fake-api.ts";
import { hostApi, type Host } from "./host-api.ts";
import * as signIn from "./states/sign-in-ended.ts";
import { clearSignedOut, reportSignedOut } from "./states/sign-in-ended.ts";

beforeEach(() => {
  vi.spyOn(signIn, "reportSignedOut");
});

/**
 * A host that calls Dipper's MCP server, which answers with the result for each tool, or for
 * each command run_read_command runs, as the server sends it.
 */
function fakeHost(results: Readonly<Record<string, unknown>>) {
  const callServerTool = vi.fn<Host["callServerTool"]>(async ({ name, arguments: args }) => {
    const command = args["command"];
    const result = results[typeof command === "string" ? command : name];
    return Promise.resolve({
      content: [{ type: "text", text: JSON.stringify({ result }) }],
      structuredContent: { result },
    });
  });
  return { callServerTool };
}

const dataset: DatasetResult = {
  columns: [{ name: "orders.count", title: "Orders Count", type: "number" }],
  current: { dates: null, rows: [{ "orders.count": 3 }], truncated: false },
  comparison: null,
  note: null,
};

const theme: ThemeResult = { chart: { light: {}, dark: {} }, colors: {} };

describe("api", () => {
  it("uses the read-only summary command for exports, without generation flags", async () => {
    const result = { text: null, updatedAt: null };
    const fetch = vi.fn(async () => Promise.resolve(Response.json({ ok: true, result })));
    stubGlobal("fetch", fetch);
    const input = { app: "sales", component: "brief", inputs: { market: "US" } };
    expect(await pageApi.summary({ ...input, cachedOnly: true })).toEqual(result);
    expect(fetch).toHaveBeenCalledWith(
      "/api/commands/app.summary.get",
      expect.objectContaining({ body: JSON.stringify(input) }),
    );
    await pageApi.summary({ ...input, refresh: true });
    expect(fetch).toHaveBeenCalledWith(
      "/api/commands/app.summary",
      expect.objectContaining({ body: JSON.stringify({ ...input, refresh: true }) }),
    );
  });
  it("accepts the access notes that app.set returns after sharing a workbook", async () => {
    const result = {
      ...appSummary("forecast", "Forecast", { workbookRevision: 2 }),
      restricted: [],
    };
    stubGlobal(
      "fetch",
      vi.fn(async () => Promise.resolve(Response.json({ ok: true, result }))),
    );
    expect(await pageApi.setAppVisibility("forecast", { visibility: "workspace" })).toMatchObject({
      id: "forecast",
      workbookRevision: 2,
    });
  });
  it("shares identical breakdowns within a catalog, keeping different definitions separate", async () => {
    const region = { name: "sales.region", title: "Region" };
    const make = (name: string, dimension: object) => ({
      name,
      title: name,
      icon: "chart-line",
      aliases: [],
      targets: [],
      apps: [],
      splitBy: [dimension],
    });
    const result = {
      metrics: [
        make("sales.net", region),
        make("sales.gross", { ...region }),
        make("sales.returns", { ...region, nuance: "Return address" }),
      ],
      can: { editWording: false, openCalculation: false, addMetric: false },
    };
    stubGlobal(
      "fetch",
      vi.fn(async () => Promise.resolve(Response.json({ ok: true, result }))),
    );
    const list = await pageApi.listMetrics();
    expect(list).toEqual<unknown>(result);
    const [net, gross, returns] = list.metrics;
    expect(gross?.splitBy).toBe(net?.splitBy);
    expect(returns?.splitBy).not.toBe(net?.splitBy);
    result.metrics.push(make("sales.tax", { ...region, title: null }));
    expect(await rejectionOf(pageApi.listMetrics())).toBeInstanceOf(ApiError);
  });

  it("accepts access warnings when the app visibility changes", async () => {
    const result = {
      ...appSummary("trading", "Trading"),
      restricted: ["Some readers need a scope."],
    };
    stubGlobal(
      "fetch",
      vi.fn(async () => Promise.resolve(Response.json({ ok: true, result }))),
    );
    expect(await pageApi.setAppVisibility("trading", { visibility: "workspace" })).toEqual(result);
  });
  it("combines the caller's cancellation with the request deadline", async () => {
    const controller = new AbortController();
    const fetch = vi.fn(async (_path: string, init?: RequestInit) => {
      const signal = init?.signal;
      return new Promise<Response>((_resolve, reject) => {
        signal?.addEventListener(
          "abort",
          () => {
            reject(new DOMException("Aborted", "AbortError"));
          },
          { once: true },
        );
      });
    });
    stubGlobal("fetch", fetch);
    const loading = pageApi.runDataset("sales", "totals", {}, { signal: controller.signal });
    controller.abort();
    const signal = fetch.mock.calls[0]?.[1]?.signal;
    expect(signal).not.toBe(controller.signal);
    expect(signal?.aborted).toBe(true);
    expect(await rejectionOf(loading)).toBeInstanceOf(ApiError);
  });

  it("returns ApiError, not SyntaxError, when a server sends HTML instead of JSON", async () => {
    stubGlobal(
      "fetch",
      vi.fn(async () => Promise.resolve(new Response("<html>Sign in</html>"))),
    );
    expect(await rejectionOf(pageApi.session())).toBeInstanceOf(ApiError);
    expect(await rejectionOf(pageApi.listApps())).toBeInstanceOf(ApiError);
    expect(await rejectionOf(callRoute("/api/chat", "GET"))).toBeInstanceOf(ApiError);
  });

  it("reports an unreadable access.edit result as an ApiError", async () => {
    stubGlobal(
      "fetch",
      vi.fn(async () => Promise.resolve(Response.json({ ok: true, result: { results: [{}] } }))),
    );
    expect(await rejectionOf(pageApi.addPerson("maya@acme.com", "viewer"))).toBeInstanceOf(
      ApiError,
    );
  });
  it("sends all five role changes in one access.edit command", async () => {
    const fetch = vi.fn(async () =>
      Promise.resolve(Response.json({ ok: true, result: { results: [] } })),
    );
    stubGlobal("fetch", fetch);
    const people = ["sam", "li", "omar", "ana", "nia"].map((name) => `${name}@acme.com`);
    await pageApi.changePeopleRole(people, "editor");
    const ops = people.map((email) => ({ op: "person.change", email, role: "editor" }));
    expect(fetch).toHaveBeenCalledExactlyOnceWith(
      "/api/commands/access.edit",
      expect.objectContaining({ body: JSON.stringify({ ops }) }),
    );
  });

  it("sends one draft edit through app.edit and accepts its review link", async () => {
    const draft = draftView({ id: "sales", title: "Sales", layout: [] }, { version: 2 });
    const result = { ...draft, path: "/apps/sales" };
    const fetch = vi.fn(async () => Promise.resolve(Response.json({ ok: true, result })));
    stubGlobal("fetch", fetch);
    const op = { op: "layout.resize", id: "orders", w: 6 } satisfies Parameters<
      typeof pageApi.editApp
    >[1];
    expect(await pageApi.editApp("sales", op)).toMatchObject(result);
    expect(fetch).toHaveBeenCalledWith(
      "/api/commands/app.edit",
      expect.objectContaining({
        body: JSON.stringify({ app: "sales", ops: [op] }),
      }),
    );
  });
  it("pins and unpins an app and a hub with pin.add and pin.remove", async () => {
    const pins = [{ id: "sales", pinnedAt: "2026-11-18T12:00:00.000Z" }];
    const fetch = vi.fn(async () => Promise.resolve(Response.json({ ok: true, result: pins })));
    stubGlobal("fetch", fetch);
    expect(await pageApi.pinApp("sales")).toEqual(pins);
    await pageApi.unpinApp("sales");
    await pageApi.pinHub("revenue");
    await pageApi.unpinHub("revenue");
    expect(fetch.mock.calls).toEqual<[string, unknown][]>([
      ["/api/commands/pin.add", expect.objectContaining({ body: '{"app":"sales"}' })],
      ["/api/commands/pin.remove", expect.objectContaining({ body: '{"app":"sales"}' })],
      ["/api/commands/pin.add", expect.objectContaining({ body: '{"hub":"revenue"}' })],
      ["/api/commands/pin.remove", expect.objectContaining({ body: '{"hub":"revenue"}' })],
    ]);
  });

  it("asks for a raw table's and a model's values up to 4,000 characters", async () => {
    const fetch = vi.fn(async (route: string) =>
      Promise.resolve(
        Response.json({
          ok: true,
          result: route.endsWith("mart.rows")
            ? { mart: "fct_orders", table: "marts.fct_orders", columns: {}, rows: [] }
            : { dataset: "SHOPIFY_ORDERS_RAW", tables: [] },
        }),
      ),
    );
    stubGlobal("fetch", fetch);
    await pageApi.lookAtRaw("shopify_orders_dlt_load", "ORDERS");
    await pageApi.getModelRows("fct_orders");
    expect(fetch.mock.calls).toEqual<[string, unknown][]>([
      [
        "/api/commands/source.raw.look",
        expect.objectContaining({
          body: '{"load":"shopify_orders_dlt_load","table":"ORDERS","rows":50,"characters":4000}',
        }),
      ],
      [
        "/api/commands/mart.rows",
        expect.objectContaining({ body: '{"mart":"fct_orders","rows":50,"characters":4000}' }),
      ],
    ]);
  });

  it("changes Home's choices with home.set, sending null for a choice that goes back", async () => {
    const home = {
      metrics: [],
      period: {
        current: { first: "2026-11-11", last: "2026-11-17" },
        previous: { first: "2026-11-04", last: "2026-11-10" },
      },
      chosen: false,
      canChoose: true,
      canRefresh: false,
    };
    const fetch = vi.fn(async () => Promise.resolve(Response.json({ ok: true, result: home })));
    stubGlobal("fetch", fetch);
    expect(await pageApi.setHome({ metrics: null, range: null })).toEqual(home);
    expect(fetch.mock.calls).toEqual<[string, unknown][]>([
      [
        "/api/commands/home.set",
        expect.objectContaining({ body: '{"metrics":null,"range":null}' }),
      ],
    ]);
  });

  it("downloads a dataset's CSV as a file, named as the server names it", async () => {
    const fetch = vi.fn(async () =>
      Promise.resolve(
        new Response("Orders\r\n3\r\n", {
          headers: {
            "content-type": "text/csv; charset=utf-8",
            "content-disposition": 'attachment; filename="sales-totals.csv"',
          },
        }),
      ),
    );
    stubGlobal("fetch", fetch);
    const file = await pageApi.exportDataset("sales", "totals", { channel: "web" });
    expect(file.filename).toBe("sales-totals.csv");
    expect(await file.csv.text()).toBe("Orders\r\n3\r\n");
    expect(fetch).toHaveBeenCalledWith(
      "/api/downloads/dataset",
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({ app: "sales", dataset: "totals", inputs: { channel: "web" } }),
      }),
    );
  });

  it("shows why a download failed before it started", async () => {
    const failed = { ok: false, error: { code: "invalid_input", message: "Too many rows." } };
    stubGlobal(
      "fetch",
      vi.fn(async () => Promise.resolve(new Response(JSON.stringify(failed)))),
    );
    expect(await rejectionOf(pageApi.exportDataset("sales", "totals", {}))).toEqual(
      new ApiError("Too many rows.", { code: "invalid_input" }),
    );
  });

  it("says a download stopped partway instead of saving part of a CSV", async () => {
    const body = new ReadableStream({
      start(controller) {
        controller.enqueue(new TextEncoder().encode("Orders\r\n"));
        controller.error(new TypeError("network error"));
      },
    });
    stubGlobal(
      "fetch",
      vi.fn(async () =>
        Promise.resolve(new Response(body, { headers: { "content-type": "text/csv" } })),
      ),
    );
    const stopped = await rejectionOf(pageApi.exportDataset("sales", "totals", {}));
    expect(stopped).toMatchObject({
      name: "ApiError",
      message: "The download stopped before it finished. Try again.",
    });
    expect(stopped.cause).toBeInstanceOf(TypeError);
  });

  it("sends a failed sign-in back to the page it started on, as one that worked", async () => {
    const back = "/apps/weekly-sales?channel=online#orders";
    const fetch = vi.fn<(path: string, init?: RequestInit) => Promise<Response>>(async (path) =>
      Promise.resolve(
        new Response(JSON.stringify(path.endsWith("/social") ? { url: "https://google" } : {})),
      ),
    );
    stubGlobal("fetch", fetch);
    await pageApi.emailLink("sam@acme.com", back);
    await pageApi.googleUrl(back);
    const bodies = fetch.mock.calls.map(([, init]): unknown =>
      typeof init?.body === "string" ? JSON.parse(init.body) : undefined,
    );
    expect(bodies).toEqual([
      { email: "sam@acme.com", callbackURL: back, errorCallbackURL: back },
      { provider: "google", callbackURL: back, errorCallbackURL: back },
    ]);
  });
});

describe("a command's failure", () => {
  afterEach(() => {
    clearSignedOut();
  });

  /** Answers every call as the server does, in JSON. */
  const answer = (status: number, body: unknown) => {
    stubGlobal(
      "fetch",
      vi.fn(async () => Promise.resolve(Response.json(body, { status }))),
    );
  };

  it("checks every dataset cell on the web and in a host, even after a valid reply", async () => {
    const invalid = {
      ...dataset,
      current: { ...dataset.current, rows: [...dataset.current.rows, { "orders.count": [] }] },
    };
    answer(200, { ok: true, result: dataset });
    expect(await pageApi.runDataset("sales", "totals", {})).toEqual(dataset);
    answer(200, { ok: true, result: invalid });
    expect(await rejectionOf(pageApi.runDataset("sales", "totals", {}))).toBeInstanceOf(ApiError);
    const host = fakeHost({ run_dataset: invalid });
    expect(await rejectionOf(hostApi(host).runDataset("sales", "totals", {}))).toBeInstanceOf(
      ApiError,
    );
  });

  it("carries the command's error code, so the page can tell restricted from failed", async () => {
    const message = "You can't query orders.cogs. It is hidden from your groups.";
    answer(200, { ok: false, error: { code: "restricted", message } });
    expect(await rejectionOf(pageApi.runDataset("sales", "totals", {}))).toMatchObject({
      name: "ApiError",
      code: "restricted",
      message,
    });
    expect(reportSignedOut).not.toHaveBeenCalled();
  });

  it("keeps the server's message when a command or a download answers 403", async () => {
    const message = "Pick who you are viewing as first.";
    answer(403, { ok: false, error: { code: "forbidden", message } });
    const refused = { name: "ApiError", code: "forbidden", message };
    expect(await rejectionOf(pageApi.runDataset("sales", "totals", {}))).toMatchObject(refused);
    expect(await rejectionOf(pageApi.exportDataset("sales", "totals", {}))).toMatchObject(refused);
    expect(reportSignedOut).not.toHaveBeenCalled();
  });

  it("reports an ended sign-in when a command or a download answers 401", async () => {
    answer(401, { ok: false, error: { code: "forbidden", message: "Sign in first." } });
    expect(await rejectionOf(pageApi.runDataset("sales", "totals", {}))).toMatchObject({
      code: "forbidden",
      message: "Sign in first.",
    });
    expect(reportSignedOut).toHaveBeenCalledTimes(1);
    expect(await rejectionOf(pageApi.exportDataset("sales", "totals", {}))).toMatchObject({
      message: "Sign in first.",
    });
    expect(reportSignedOut).toHaveBeenCalledTimes(2);
  });

  it("doesn't take a 401 from the sign-in routes for an ended sign-in", async () => {
    answer(401, { message: "Unauthorized" });
    expect((await rejectionOf(pageApi.signOut())).message).toMatch("Dipper's server failed (401).");
    expect(reportSignedOut).not.toHaveBeenCalled();
  });

  it("only accepts an explicit sign-out confirmation", async () => {
    answer(200, { success: false });
    expect(await rejectionOf(pageApi.signOut())).toBeInstanceOf(ApiError);
    answer(200, { success: true });
    const completed: Promise<unknown> = pageApi.signOut();
    expect(await completed).toBeUndefined();
  });
});

describe("hostApi", () => {
  it("runs a dataset with run_dataset", async () => {
    const host = fakeHost({ run_dataset: dataset });
    expect(await hostApi(host).runDataset("sales", "totals", { channel: "online" })).toEqual(
      dataset,
    );
    expect(host.callServerTool).toHaveBeenCalledWith({
      name: "run_dataset",
      arguments: { app: "sales", dataset: "totals", inputs: { channel: "online" } },
    });
  });

  it("returns the time a dataset's data is complete up to, which the tool sends beside it", async () => {
    const asOf = "2026-11-10T11:00:00.000Z";
    const callServerTool = async () =>
      Promise.resolve({
        content: [{ type: "text", text: JSON.stringify({ result: dataset, asOf }) }],
        structuredContent: { result: dataset, asOf },
      });
    const api = hostApi({ callServerTool });
    expect(await api.runDataset("sales", "totals", {})).toEqual({ ...dataset, asOf });
    const unknown = async () =>
      Promise.resolve({ structuredContent: { result: dataset, asOf: null } });
    expect(await hostApi({ callServerTool: unknown }).runDataset("sales", "totals", {})).toEqual({
      ...dataset,
      asOf: null,
    });
  });

  it("reads the theme, calendar, and options with run_read_command", async () => {
    const host = fakeHost({
      "theme.get": theme,
      "calendar.get": { weekStart: "monday", timezone: "America/New_York" },
      "input.options": { options: ["online"] },
    });
    const api = hostApi(host);
    expect(await api.theme()).toEqual(theme);
    expect(await api.calendar()).toEqual({
      weekStart: "monday",
      timezone: "America/New_York",
    });
    expect(await api.options("sales", "channel")).toEqual({ options: ["online"] });
    const read = (command: string, input: object) => ({
      name: "run_read_command",
      arguments: { command, input },
    });
    expect(host.callServerTool.mock.calls.map(([params]) => params)).toEqual([
      read("theme.get", {}),
      read("calendar.get", {}),
      read("input.options", { app: "sales", input: "channel" }),
    ]);
  });

  it("requests dataset.dimensions and forwards splitBy and slice to dataset.run", async () => {
    const bodies: unknown[] = [];
    const requestUrl = (input: RequestInfo | URL): string =>
      typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      bodies.push(typeof init?.body === "string" ? JSON.parse(init.body) : undefined);
      const url = requestUrl(input);
      const result = url.endsWith("/dataset.dimensions")
        ? {
            dimensions: [
              {
                name: "orders.sales_channel",
                title: "Sales channel",
                cube: "orders",
                cubeTitle: "Orders",
              },
            ],
          }
        : dataset;
      return Promise.resolve(Response.json({ ok: true, result }));
    });
    stubGlobal("fetch", fetchMock);

    expect(await pageApi.listSplitDimensions("sales", "totals")).toEqual({
      dimensions: [
        {
          name: "orders.sales_channel",
          title: "Sales channel",
          cube: "orders",
          cubeTitle: "Orders",
        },
      ],
    });
    await pageApi.runDataset(
      "sales",
      "totals",
      { range: "last_7_days" },
      {
        splitBy: "orders.sales_channel",
        slice: [{ member: "orders.region", value: "West" }],
      },
    );

    expect(bodies).toEqual([
      {
        app: "sales",
        dataset: "totals",
      },
      {
        app: "sales",
        dataset: "totals",
        inputs: { range: "last_7_days" },
        splitBy: "orders.sales_channel",
        slice: [{ member: "orders.region", value: "West" }],
      },
    ]);
  });

  it("fails with the command's message when the tool fails", async () => {
    const callServerTool = async () =>
      Promise.resolve({
        isError: true,
        content: [{ type: "text", text: "not_found: There is no app sales." }],
      });
    expect(await rejectionOf(hostApi({ callServerTool }).theme())).toEqual(
      new ApiError("There is no app sales.", { code: "not_found" }),
    );
  });

  it("fails clearly when the tool's result isn't what the command returns", async () => {
    expect(await rejectionOf(hostApi(fakeHost({ "theme.get": { colors: {} } })).theme())).toEqual(
      new ApiError("Dipper's server sent a reply the page can't read."),
    );
  });
});
