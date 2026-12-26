import { afterEach, expect, it, mock, spyOn } from "bun:test";
import { api } from "./api.ts";
import { hostApi, type Host } from "./host-api.ts";
import { UNREADABLE } from "./response.ts";

afterEach(() => {
  mock.restore();
});

const result = {
  columns: [{ name: "orders.count", title: "Orders", type: "number" }],
  current: { dates: null, rows: [{ "orders.count": 9 }], truncated: false },
  comparison: null,
  note: null,
};

it("does not ask the host for a dataset after its view has closed", async () => {
  const callServerTool = mock(async () => Promise.resolve({ structuredContent: { result } }));
  const controller = new AbortController();
  const reason = new Error("View closed");
  controller.abort(reason);
  const read = hostApi({ callServerTool }).runDataset(
    "sales",
    "orders",
    {},
    { signal: controller.signal },
  );
  expect(await read.catch((error: unknown) => error)).toBe(reason);
  expect(callServerTool).not.toHaveBeenCalled();
});

it("cancels the host request when the input changes and ignores a late answer", async () => {
  const controller = new AbortController();
  const reply = Promise.withResolvers<unknown>();
  let received: AbortSignal | undefined;
  const host: Host = {
    callServerTool: async (_params, options) => {
      received = options?.signal;
      return reply.promise;
    },
  };
  const read = hostApi(host).runDataset("sales", "orders", {}, { signal: controller.signal });
  const reason = new Error("New filter");
  controller.abort(reason);
  reply.resolve({ structuredContent: { result } });
  expect(received).toBe(controller.signal);
  expect(await read.catch((error: unknown) => error)).toBe(reason);
});

it("sends the same slices through the host and web, leaving draft selection to the web", async () => {
  const reply = { result, asOf: null };
  const callServerTool = mock<Host["callServerTool"]>(async () =>
    Promise.resolve({ structuredContent: reply }),
  );
  const transport = spyOn(globalThis, "fetch").mockResolvedValue(
    Response.json({ ok: true, ...reply }),
  );
  const slice = [{ member: "orders.channel", value: null }];
  const options = {
    draft: true,
    splitBy: "orders.region",
    slice,
    signal: new AbortController().signal,
  };
  const inputs = { year: "2026" };
  const input = { app: "sales", dataset: "orders", inputs, splitBy: options.splitBy, slice };
  const embedded = await hostApi({ callServerTool }).runDataset("sales", "orders", inputs, options);
  expect(transport).not.toHaveBeenCalled();
  expect(callServerTool.mock.calls[0]?.[0]).toEqual({
    name: "run_read_command",
    arguments: { command: "dataset.run", input },
  });
  const web = await api.runDataset("sales", "orders", inputs, options);
  expect(transport.mock.calls[0]?.[0]).toBe("/api/commands/dataset.run");
  const posted = transport.mock.calls[0]?.[1]?.body;
  const body: unknown = typeof posted === "string" ? JSON.parse(posted) : posted;
  expect(body).toEqual({ ...input, draft: true });
  expect(embedded).toEqual<unknown>({ ...result, asOf: null });
  expect(web).toEqual(embedded);
});

it("keeps the time on a sparkline, rejects malformed rows and preserves host refusals", async () => {
  const asOf = "2026-01-04T00:00:00Z";
  const responses: unknown[] = [
    { structuredContent: { result, asOf } },
    { structuredContent: { result: { ...result, current: { rows: "bad" } } } },
    { isError: true, content: [{ text: "restricted: Hidden from your group." }] },
  ];
  const requests: unknown[] = [];
  const host = hostApi({
    callServerTool: async (params) => {
      requests.push(params);
      return Promise.resolve(responses.shift());
    },
  });
  const read = async () => host.runDataset("sales", "orders", {}, { sparkline: true });
  expect(await read()).toEqual<unknown>({ ...result, asOf });
  expect(requests[0]).toMatchObject({ arguments: { input: { sparkline: true } } });
  expect(await read().catch((error: unknown) => error)).toMatchObject({ message: UNREADABLE });
  expect(await read().catch((error: unknown) => error)).toMatchObject({
    code: "restricted",
    message: "Hidden from your group.",
  });
});
