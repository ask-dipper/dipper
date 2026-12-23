import { describe, expect, it, vi } from "bun:test";
import { fakeApi } from "../../../test/client/fake-api.ts";
import { captureRead, dispatchBridgeCall } from "./bridge.ts";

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
  it("keeps screenshots read-only even on the local picker", async () => {
    const api = fakeApi({});
    for (const method of [
      "navigate",
      "preferences.set",
      "actions.request",
      "tables.insert",
      "tables.update",
      "tables.delete",
      "python.run",
    ]) {
      const response = await dispatchBridgeCall({
        capture: true,
        request: { type: "dipper:request", id: "shot", method },
        appId: "crm",
        isDraft: true,
        api,
        onNavigate: vi.fn(),
      });
      expect(response).toMatchObject({
        ok: false,
        error: "This SDK method is unavailable in a read-only screenshot.",
      });
    }
  });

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
      { table: "notes", limit: 501 },
      "dipper.tables.find requires { table, filter?, limit? }.",
    ],
    ["tables.insert", { table: "notes" }, "dipper.tables.insert requires { table, record }."],
    [
      "tables.update",
      { table: "notes", id: "1", patch: {}, version: 0 },
      "dipper.tables.update requires { table, id, patch, version? }.",
    ],
    ["tables.delete", { table: "notes" }, "dipper.tables.delete requires { table, id }."],
    ["python.run", undefined, "dipper.python.run requires { fn, input? }."],
    ["actions.request", {}, "dipper.actions.request requires { command, payload? }."],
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
    const runCustomDataset = vi.fn(async () =>
      Promise.resolve({
        columns: [{ name: "orders.count", title: "Orders", type: "number" as const }],
        current: { dates: null, rows: [{ "orders.count": 12 }], truncated: false },
        comparison: null,
        note: null,
      }),
    );
    const runCustomQuery = vi.fn(async () =>
      Promise.resolve({
        columns: [{ name: "orders.count", title: "Orders", type: "number" as const }],
        rows: [{ "orders.count": 9 }],
        truncated: false,
      }),
    );
    const api = fakeApi({ runCustomDataset, runCustomQuery });

    const ds = await dispatchBridgeCall({
      capture: true,
      request: {
        type: "dipper:request",
        id: "r1",
        method: "dataset",
        payload: { dataset: "directory", inputs: { region: "UK" } },
      },
      appId: "crm",
      isDraft: true,
      api,
      onNavigate: vi.fn(),
    });
    expect(ds).toMatchObject({ type: "dipper:response", id: "r1", ok: true });
    expect(runCustomDataset).toHaveBeenCalledWith("crm", "directory", { region: "UK" }, true);

    const q = await dispatchBridgeCall({
      request: {
        type: "dipper:request",
        id: "r2",
        method: "query",
        payload: { query: { measures: ["orders.count"] } },
      },
      appId: "crm",
      isDraft: false,
      api,
      onNavigate: vi.fn(),
    });
    expect(q).toMatchObject({ type: "dipper:response", id: "r2", ok: true });
    expect(runCustomQuery).toHaveBeenCalledWith("crm", { measures: ["orders.count"] }, false);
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
          admin: false,
          groups: ["uk"],
          admins: ["maya@acme.com"],
          methods: ["email" as const],
          people: [
            { email: "maya@acme.com", role: "editor" as const, admin: true, groups: ["finance"] },
          ],
        }),
    });
    const res = await dispatchBridgeCall({
      request: { type: "dipper:request", id: "r3", method: "user.current", payload: {} },
      appId: "crm",
      isDraft: false,
      api,
      onNavigate: vi.fn(),
    });
    expect(res).toEqual({
      type: "dipper:response",
      id: "r3",
      ok: true,
      result: { email: "sam@acme.com", name: "Sam Rivera", role: "viewer" },
    });
  });

  it("allows internal Dipper navigation and blocks external URLs, protocol-relative URLs, and unknown methods", async () => {
    const onNavigate = vi.fn();
    const api = fakeApi({});

    const okNav = await dispatchBridgeCall({
      request: {
        type: "dipper:request",
        id: "r4",
        method: "navigate",
        payload: { path: "/apps/weekly-sales?channel=web" },
      },
      appId: "crm",
      isDraft: false,
      api,
      onNavigate,
    });
    expect(okNav).toEqual({
      type: "dipper:response",
      id: "r4",
      ok: true,
      result: { path: "/apps/weekly-sales?channel=web" },
    });
    expect(onNavigate).toHaveBeenCalledWith("/apps/weekly-sales?channel=web");

    for (const badPath of ["https://evil.example", "//evil.example/x", "javascript:alert(1)"]) {
      const blocked = await dispatchBridgeCall({
        request: {
          type: "dipper:request",
          id: "r5",
          method: "navigate",
          payload: { path: badPath },
        },
        appId: "crm",
        isDraft: false,
        api,
        onNavigate,
      });
      expect(blocked).toMatchObject({ ok: false });
    }

    const unknown = await dispatchBridgeCall({
      request: { type: "dipper:request", id: "r6", method: "shell.exec", payload: {} },
      appId: "crm",
      isDraft: false,
      api,
      onNavigate,
    });
    expect(unknown).toMatchObject({ ok: false });
  });

  it("routes preferences and operational table SDK calls with draft flag and concurrency version", async () => {
    const sampleRecord = {
      id: "rec_1",
      version: 1,
      data: { customer_key: "cust_1", stage: "outreach", note: "Called" },
      createdBy: "maya@acme.com",
      createdAt: "2026-04-01T10:00:00.000Z",
      updatedBy: "maya@acme.com",
      updatedAt: "2026-04-01T10:00:00.000Z",
    };
    const getCustomPref = vi.fn(async () => Promise.resolve({ dark: true }));
    const setCustomPref = vi.fn(async () => Promise.resolve({ dark: false }));
    const findAppRecords = vi.fn(async () => Promise.resolve([sampleRecord]));
    const insertAppRecord = vi.fn(async () => Promise.resolve(sampleRecord));
    const updateAppRecord = vi.fn(async () =>
      Promise.resolve({
        ...sampleRecord,
        version: 2,
        data: { ...sampleRecord.data, stage: "replied" },
      }),
    );
    const deleteAppRecord = vi.fn(async () =>
      Promise.resolve({ deleted: true as const, id: "rec_1" }),
    );
    const api = fakeApi({
      getCustomPref,
      setCustomPref,
      findAppRecords,
      insertAppRecord,
      updateAppRecord,
      deleteAppRecord,
    });

    const pGet = await dispatchBridgeCall({
      request: {
        type: "dipper:request",
        id: "p1",
        method: "preferences.get",
        payload: { key: "ui" },
      },
      appId: "crm",
      isDraft: false,
      api,
      onNavigate: vi.fn(),
    });
    expect(pGet).toEqual({ type: "dipper:response", id: "p1", ok: true, result: { dark: true } });
    expect(getCustomPref).toHaveBeenCalledWith("crm", "ui", false);

    const pSet = await dispatchBridgeCall({
      request: {
        type: "dipper:request",
        id: "p2",
        method: "preferences.set",
        payload: { key: "ui", value: { dark: false } },
      },
      appId: "crm",
      isDraft: true,
      api,
      onNavigate: vi.fn(),
    });
    expect(pSet).toEqual({ type: "dipper:response", id: "p2", ok: true, result: { dark: false } });
    expect(setCustomPref).toHaveBeenCalledWith("crm", "ui", { dark: false }, true);

    const tFind = await dispatchBridgeCall({
      request: {
        type: "dipper:request",
        id: "t1",
        method: "tables.find",
        payload: { table: "winback_notes", filter: { stage: "outreach" }, limit: 25 },
      },
      appId: "crm",
      isDraft: true,
      api,
      onNavigate: vi.fn(),
    });
    expect(tFind).toEqual({ type: "dipper:response", id: "t1", ok: true, result: [sampleRecord] });
    expect(findAppRecords).toHaveBeenCalledWith("crm", "winback_notes", {
      filter: { stage: "outreach" },
      limit: 25,
      draft: true,
    });

    const tInsert = await dispatchBridgeCall({
      request: {
        type: "dipper:request",
        id: "t2",
        method: "tables.insert",
        payload: { table: "winback_notes", record: { customer_key: "cust_1", note: "Called" } },
      },
      appId: "crm",
      isDraft: false,
      api,
      onNavigate: vi.fn(),
    });
    expect(tInsert).toEqual({ type: "dipper:response", id: "t2", ok: true, result: sampleRecord });
    expect(insertAppRecord).toHaveBeenCalledWith(
      "crm",
      "winback_notes",
      { customer_key: "cust_1", note: "Called" },
      false,
    );

    const tUpdate = await dispatchBridgeCall({
      request: {
        type: "dipper:request",
        id: "t3",
        method: "tables.update",
        payload: { table: "winback_notes", id: "rec_1", patch: { stage: "replied" }, version: 1 },
      },
      appId: "crm",
      isDraft: false,
      api,
      onNavigate: vi.fn(),
    });
    expect(tUpdate).toMatchObject({
      type: "dipper:response",
      id: "t3",
      ok: true,
      result: { version: 2 },
    });
    expect(updateAppRecord).toHaveBeenCalledWith(
      "crm",
      "winback_notes",
      "rec_1",
      { stage: "replied" },
      { version: 1, draft: false },
    );

    const tDelete = await dispatchBridgeCall({
      request: {
        type: "dipper:request",
        id: "t4",
        method: "tables.delete",
        payload: { table: "winback_notes", id: "rec_1" },
      },
      appId: "crm",
      isDraft: false,
      api,
      onNavigate: vi.fn(),
    });
    expect(tDelete).toEqual({
      type: "dipper:response",
      id: "t4",
      ok: true,
      result: { deleted: true, id: "rec_1" },
    });
    expect(deleteAppRecord).toHaveBeenCalledWith("crm", "winback_notes", "rec_1", false);
  });

  it("routes dipper.python.run with AbortSignal and requires host confirmation for dipper.actions.request", async () => {
    const controller = new AbortController();
    const runCustomPython = vi.fn(async () =>
      Promise.resolve({
        label: "Analysis" as const,
        function: "forecast",
        draft: false,
        output: { p50: 4200 },
        printed: "",
        ms: 320,
      }),
    );
    const previewCustomAction = vi.fn(async () =>
      Promise.resolve({
        app: "crm",
        appTitle: "Retention CRM",
        command: "app.create",
        summary: "Creates an app in a draft",
        description: "Creates an app in a draft.",
        role: "editor" as const,
        input: { app: "winback-report", title: "Winback Report" },
        canApprove: true,
      }),
    );
    const runCustomAction = vi.fn(async () =>
      Promise.resolve({
        command: "app.create",
        result: { id: "winback-report", path: "/apps/winback-report" },
      }),
    );
    const api = fakeApi({ runCustomPython, previewCustomAction, runCustomAction });

    const py = await dispatchBridgeCall({
      request: {
        type: "dipper:request",
        id: "py1",
        method: "python.run",
        payload: { fn: "forecast", input: { discount: 15 } },
      },
      appId: "crm",
      isDraft: false,
      api,
      onNavigate: vi.fn(),
      signal: controller.signal,
    });
    expect(py).toMatchObject({
      type: "dipper:response",
      id: "py1",
      ok: true,
      result: { label: "Analysis", output: { p50: 4200 } },
    });
    expect(runCustomPython).toHaveBeenCalledWith(
      "crm",
      "forecast",
      { discount: 15 },
      { draft: false, signal: controller.signal },
    );

    const cancelled = await dispatchBridgeCall({
      request: {
        type: "dipper:request",
        id: "act1",
        method: "actions.request",
        payload: {
          command: "app.create",
          payload: { app: "winback-report", title: "Winback Report" },
        },
      },
      appId: "crm",
      isDraft: false,
      api,
      onNavigate: vi.fn(),
      onConfirmAction: async () => Promise.resolve(false),
    });
    expect(cancelled).toMatchObject({ ok: false, error: "Action cancelled by user." });
    expect(runCustomAction).not.toHaveBeenCalled();

    const approved = await dispatchBridgeCall({
      request: {
        type: "dipper:request",
        id: "act2",
        method: "actions.request",
        payload: {
          command: "app.create",
          payload: { app: "winback-report", title: "Winback Report" },
        },
      },
      appId: "crm",
      isDraft: false,
      api,
      onNavigate: vi.fn(),
      onConfirmAction: async () => Promise.resolve(true),
    });
    expect(approved).toEqual({
      type: "dipper:response",
      id: "act2",
      ok: true,
      result: { id: "winback-report", path: "/apps/winback-report" },
    });
    expect(runCustomAction).toHaveBeenCalledWith("crm", "app.create", {
      app: "winback-report",
      title: "Winback Report",
    });
  });
});
