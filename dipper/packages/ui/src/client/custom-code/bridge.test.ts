import { describe, expect, it, vi } from "bun:test";
import { fakeApi } from "../../../test/client/fake-api.ts";
import type { BridgeApi } from "../api.ts";
import { captureRead, dispatchBridgeCall, type BridgeDispatch } from "./bridge.ts";

/** Sends one SDK call from the published CRM app, unless `call` says otherwise. */
const send = async (
  api: BridgeApi,
  method: string,
  payload?: unknown,
  call: Partial<BridgeDispatch> = {},
) =>
  dispatchBridgeCall({
    request: { type: "dipper:request", id: "r1", method, payload },
    appId: "crm",
    isDraft: false,
    api,
    onNavigate: vi.fn(),
    ...call,
  });

it("traces only the host result, measure and dates, never raw filters, rows or preference values", () => {
  const dateRange: [string, string] = ["2025-01-01", "2025-02-01"];
  const time = { dimension: "orders.at", dateRange };
  const query = {
    measures: ["orders.count"],
    timeDimensions: [time],
    filters: [{ member: "orders.label", operator: "equals", values: ["private"] }],
  };
  const rows = [{ "orders.label": "private" }];
  const request = { type: "dipper:request", id: "1" } as const;
  const response = { type: "dipper:response", id: "1", ok: true } as const;
  expect(
    captureRead(
      { ...request, method: "query", payload: { query } },
      { ...response, result: { rows } },
    ),
  ).toEqual({
    method: "query",
    ok: true,
    measures: ["orders.count"],
    timeDimensions: [time],
    rows: 1,
  });
  expect(
    captureRead(
      { ...request, method: "dataset", payload: { dataset: "week", inputs: { code: "private" } } },
      { ...response, result: { current: { rows } } },
    ),
  ).toEqual({
    method: "dataset",
    ok: true,
    dataset: "week",
    rows: 1,
  });
  expect(
    captureRead({ ...request, method: "preferences.get" }, { ...response, result: "private" }),
  ).toEqual({
    method: "preferences.get",
    ok: true,
  });
});

it("keeps a failed query readable when the request includes oversized fields", () => {
  const long = "a".repeat(200);
  const query = {
    measures: ["orders.count"],
    timeDimensions: [
      { dimension: `orders.${long}`, dateRange: "today" },
      { dimension: "orders.at", dateRange: long },
      { dimension: "orders.placed", dateRange: "today" },
    ],
  };
  expect(
    captureRead(
      { type: "dipper:request", id: "1", method: "query", payload: { query } },
      { type: "dipper:response", id: "1", ok: false, error: "Invalid date" },
    ),
  ).toEqual({
    method: "query",
    ok: false,
    error: "Invalid date",
    measures: ["orders.count"],
    timeDimensions: [
      { dimension: "orders.at" },
      { dimension: "orders.placed", dateRange: "today" },
    ],
  });
});

describe("dispatchBridgeCall", () => {
  it.each([
    ["dataset", { dataset: "" }, "dipper.dataset requires { dataset, inputs? }."],
    ["query", { query: { measures: "orders.count" } }, "dipper.query requires a valid Cube query."],
    [
      "navigate",
      { path: "" },
      "dipper.navigate only accepts internal Dipper paths starting with '/'.",
    ],
    [
      "navigate",
      { path: "//evil.example/x" },
      "dipper.navigate only accepts internal Dipper paths starting with '/'.",
    ],
    ["preferences.get", {}, "dipper.preferences.get requires { key }."],
    ["preferences.set", { value: 1 }, "dipper.preferences.set requires { key, value }."],
    [
      "tables.find",
      { table: "notes", limit: 10_001 },
      "dipper.tables.find requires { table, filter?, limit? }.",
    ],
    [
      "tables.page",
      { table: "notes", offset: -1 },
      "dipper.tables.page requires { table, filter?, limit?, offset? }.",
    ],
    ["tables.insert", { table: "notes" }, "dipper.tables.insert requires { table, record }."],
    [
      "tables.update",
      { table: "notes", id: "1", patch: {}, version: 0 },
      "dipper.tables.update requires { table, id, patch, version? }.",
    ],
    ["tables.delete", { table: "notes" }, "dipper.tables.delete requires { table, id }."],
    ["function", undefined, "dipper.function requires { name, params? }."],
    ["actions.request", {}, "dipper.actions.request requires { command, payload? }."],
    [
      "download",
      { name: "order.csv", rows: [[{ sku: "A1" }]] },
      "dipper.download requires { name, rows, separator? }: 1 to 10,000 rows, each a list of up to 200 cells that are text, a number, true, false or null.",
    ],
    ["toString", {}, 'SDK method "toString" is not enabled.'],
  ])("refuses a bad %s call before it reaches the host", async (method, payload, error) => {
    const onNavigate = vi.fn();
    // Any host command this reached would answer with the fake API's own message instead.
    const response = await dispatchBridgeCall({
      request: { type: "dipper:request", id: "bad", method, payload },
      appId: "crm",
      isDraft: false,
      api: fakeApi({}),
      onNavigate,
    });
    expect(response).toEqual({ type: "dipper:response", id: "bad", ok: false, error });
    expect(onNavigate).not.toHaveBeenCalled();
  });

  it("routes dipper.dataset and dipper.query through capability-checked host commands", async () => {
    const columns = [{ name: "orders.count", title: "Orders", type: "number" as const }];
    const dataset = {
      columns,
      current: { dates: null, rows: [{ "orders.count": 12 }], truncated: false },
      comparison: null,
      note: null,
    };
    const answer = { columns, rows: [{ "orders.count": 9 }], truncated: false };
    const runCustomDataset = vi.fn(async () => Promise.resolve(dataset));
    const runCustomQuery = vi.fn(async () => Promise.resolve(answer));
    const api = fakeApi({ runCustomDataset, runCustomQuery });

    const ds = await send(
      api,
      "dataset",
      { dataset: "directory", inputs: { region: "UK" } },
      { capture: true, isDraft: true },
    );
    expect(ds).toEqual({ type: "dipper:response", id: "r1", ok: true, result: dataset });
    expect(runCustomDataset).toHaveBeenCalledWith("crm", "directory", { region: "UK" }, true);

    const query = { measures: ["orders.count"] };
    expect(await send(api, "query", { query })).toMatchObject({ ok: true, result: answer });
    expect(runCustomQuery).toHaveBeenCalledWith("crm", query, false);
  });

  it("saves in a capture only for a draft whose saves go to a throwaway copy", async () => {
    const setCustomPref = vi.fn(async () => Promise.resolve("newest"));
    const api = fakeApi({ setCustomPref });
    const save = async (extra: Partial<BridgeDispatch>) =>
      send(api, "preferences.set", { key: "sort", value: "newest" }, { capture: true, ...extra });
    expect(await save({ isDraft: true })).toMatchObject({ ok: false });
    expect(await save({ isDraft: false, scratch: true })).toMatchObject({ ok: false });
    expect(setCustomPref).not.toHaveBeenCalled();
    expect(await save({ isDraft: true, scratch: true })).toMatchObject({ ok: true });
    const action = { command: "app.create" };
    expect(
      await send(api, "actions.request", action, { capture: true, isDraft: true, scratch: true }),
    ).toMatchObject({
      ok: false,
      error: "This SDK method is unavailable in a read-only screenshot.",
    });
  });

  it("gives tables.find every record, and refuses rather than leave some out", async () => {
    const at = "2026-12-01T10:00:00.000Z";
    const by = {
      createdBy: "sam@acme.com",
      createdAt: at,
      updatedBy: "sam@acme.com",
      updatedAt: at,
    };
    const records = [{ id: "r1", version: 1, data: {}, ...by }];
    let total = 1;
    const findAppRecords = vi.fn(async () => Promise.resolve({ records, total }));
    const api = fakeApi({ findAppRecords });
    expect(await send(api, "tables.find", { table: "notes" })).toMatchObject({ result: records });
    expect(findAppRecords).toHaveBeenCalledWith("crm", "notes", { limit: 10_000, draft: false });
    total = 10_001;
    expect(await send(api, "tables.find", { table: "notes" })).toMatchObject({
      ok: false,
      error:
        "notes has 10,001 matching records, and dipper.tables.find returns at most 10,000. Pass a limit for the newest ones, or read them in pages with dipper.tables.page.",
    });
    expect(await send(api, "tables.find", { table: "notes", limit: 1 })).toMatchObject({
      ok: true,
    });
  });

  it("returns minimal viewer identity for dipper.user.current without leaking other workspace users", async () => {
    const api = fakeApi({
      session: async () =>
        Promise.resolve({
          current: "sam@acme.com",
          signedIn: true,
          picked: false,
          name: "Sam Rivera",
          role: "viewer" as const,
          fluency: "plain",
          admin: false,
          groups: ["uk"],
          admins: ["maya@acme.com"],
          methods: ["email" as const],
          people: [
            { email: "maya@acme.com", role: "editor" as const, admin: true, groups: ["finance"] },
          ],
        }),
    });
    expect(await send(api, "user.current", {})).toEqual({
      type: "dipper:response",
      id: "r1",
      ok: true,
      result: { email: "sam@acme.com", name: "Sam Rivera", role: "viewer" },
    });
  });

  it("allows internal Dipper navigation and blocks external URLs, protocol-relative URLs, and unknown methods", async () => {
    const onNavigate = vi.fn();
    const api = fakeApi({});
    const path = "/apps/weekly-sales?channel=web";
    expect(await send(api, "navigate", { path }, { onNavigate })).toMatchObject({
      ok: true,
      result: { path },
    });
    expect(onNavigate.mock.calls).toEqual([[path]]);

    for (const bad of ["https://evil.example", "//evil.example/x", "javascript:alert(1)"]) {
      expect(await send(api, "navigate", { path: bad }, { onNavigate })).toMatchObject({
        ok: false,
        error: "dipper.navigate only accepts internal Dipper paths starting with '/'.",
      });
    }
    expect(onNavigate).toHaveBeenCalledTimes(1);

    expect(await send(api, "shell.exec", {})).toMatchObject({
      ok: false,
      error: 'SDK method "shell.exec" is not enabled.',
    });
  });

  it("routes preferences and operational table SDK calls with draft flag and concurrency version", async () => {
    const record = {
      id: "rec_1",
      version: 1,
      data: { customer_key: "cust_1", stage: "outreach", note: "Called" },
      createdBy: "maya@acme.com",
      createdAt: "2026-04-01T10:00:00.000Z",
      updatedBy: "maya@acme.com",
      updatedAt: "2026-04-01T10:00:00.000Z",
    };
    const replied = { ...record, version: 2, data: { ...record.data, stage: "replied" } };
    const deleted = { deleted: true as const, id: "rec_1" };
    const commands = {
      getCustomPref: vi.fn(async () => Promise.resolve({ dark: true })),
      setCustomPref: vi.fn(async () => Promise.resolve({ dark: false })),
      findAppRecords: vi.fn(async () => Promise.resolve({ records: [record], total: 7 })),
      insertAppRecord: vi.fn(async () => Promise.resolve(record)),
      updateAppRecord: vi.fn(async () => Promise.resolve(replied)),
      deleteAppRecord: vi.fn(async () => Promise.resolve(deleted)),
    };
    const api = fakeApi(commands);
    const table = "winback_notes";
    const filter = { stage: "outreach" };
    const added = { customer_key: "cust_1", note: "Called" };
    const patch = { stage: "replied" };
    // SDK method, payload, draft, command, what the command is called with, result.
    const calls: [string, unknown, boolean, keyof typeof commands, unknown[], unknown][] = [
      ["preferences.get", { key: "ui" }, false, "getCustomPref", ["ui", false], { dark: true }],
      [
        "preferences.set",
        { key: "ui", value: { dark: false } },
        true,
        "setCustomPref",
        ["ui", { dark: false }, true],
        { dark: false },
      ],
      [
        "tables.find",
        { table, filter, limit: 25 },
        true,
        "findAppRecords",
        [table, { filter, limit: 25, draft: true }],
        [record],
      ],
      [
        "tables.page",
        { table, limit: 1, offset: 3 },
        false,
        "findAppRecords",
        [table, { limit: 1, offset: 3, draft: false }],
        { records: [record], total: 7 },
      ],
      [
        "tables.insert",
        { table, record: added },
        false,
        "insertAppRecord",
        [table, added, false],
        record,
      ],
      [
        "tables.update",
        { table, id: "rec_1", patch, version: 1 },
        false,
        "updateAppRecord",
        [table, "rec_1", patch, { version: 1, draft: false }],
        replied,
      ],
      [
        "tables.delete",
        { table, id: "rec_1" },
        false,
        "deleteAppRecord",
        [table, "rec_1", false],
        deleted,
      ],
    ];
    for (const [method, payload, isDraft, command, args, result] of calls) {
      expect(await send(api, method, payload, { isDraft })).toEqual({
        type: "dipper:response",
        id: "r1",
        ok: true,
        result,
      });
      expect(commands[command]).toHaveBeenCalledWith("crm", ...args);
    }
  });

  it("routes dipper.function with AbortSignal and requires host confirmation for dipper.actions.request", async () => {
    const { signal } = new AbortController();
    const analysis = {
      label: "Custom calculation" as const,
      function: "apps.crm.forecast",
      warnings: [],
      values: { p50: 4200 },
      tables: {},
      ms: 320,
    };
    const input = { app: "winback-report", title: "Winback Report" };
    const created = { id: "winback-report", path: "/apps/winback-report" };
    const runCustomFunction = vi.fn(async () => Promise.resolve(analysis));
    const previewCustomAction = vi.fn(async () =>
      Promise.resolve({
        app: "crm",
        appTitle: "Retention CRM",
        command: "app.create",
        summary: "Creates an app in a draft",
        description: "Creates an app in a draft.",
        role: "editor" as const,
        input,
        details: "app.create",
        canApprove: true,
      }),
    );
    const runCustomAction = vi.fn(async () =>
      Promise.resolve({ command: "app.create", result: created }),
    );
    const api = fakeApi({ runCustomFunction, previewCustomAction, runCustomAction });

    const discount = { discount: 15 };
    expect(
      await send(api, "function", { name: "forecast", params: discount }, { signal }),
    ).toMatchObject({ ok: true, result: analysis });
    expect(runCustomFunction).toHaveBeenCalledWith("crm", "forecast", discount, {
      draft: false,
      signal,
    });

    const request = async (approved: boolean) =>
      send(
        api,
        "actions.request",
        { command: "app.create", payload: input },
        { onConfirmAction: async () => Promise.resolve(approved) },
      );
    expect(await request(false)).toMatchObject({ ok: false, error: "Action cancelled by user." });
    expect(runCustomAction).not.toHaveBeenCalled();
    expect(await request(true)).toMatchObject({ ok: true, result: created });
    expect(runCustomAction).toHaveBeenCalledWith("crm", "app.create", input);
  });
});
