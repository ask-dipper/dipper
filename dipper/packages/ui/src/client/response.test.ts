import { afterEach, expect, it, mock, spyOn } from "bun:test";
import { api } from "./api.ts";
import { UNREADABLE } from "./response.ts";

afterEach(() => {
  mock.restore();
});

it("keeps a command's refusal and distinguishes unreadable JSON from a failed server", async () => {
  const error = { code: "forbidden", message: "Only editors can open the archive." };
  spyOn(globalThis, "fetch")
    .mockResolvedValueOnce(Response.json({ ok: false, error }, { status: 403 }))
    .mockResolvedValueOnce(new Response("broken"))
    .mockResolvedValueOnce(new Response("down", { status: 503 }));

  const read = async () => api.listArchivedApps().catch((cause: unknown) => cause);
  expect(await read()).toMatchObject(error);
  expect(await read()).toMatchObject({ message: UNREADABLE });
  expect(await read()).toMatchObject({ message: "Dipper's server failed (503)." });
});

it("keeps a CSV's filename or derives it from the app and dataset", async () => {
  const text = "orders\n2\n";
  const csv = { "content-type": "text/csv" };
  const named = { ...csv, "content-disposition": 'attachment; filename="weekly.csv"' };
  spyOn(globalThis, "fetch")
    .mockResolvedValueOnce(new Response(text, { headers: named }))
    .mockResolvedValueOnce(new Response(text, { headers: csv }));
  for (const filename of ["weekly.csv", "sales-orders.csv"]) {
    const file = await api.exportDataset("sales", "orders", {});
    expect(file.filename).toBe(filename);
    expect(await file.csv.text()).toBe(text);
  }
});

it("asks for a CSV past the usual limits only once the person accepts it", async () => {
  const fetched = spyOn(globalThis, "fetch").mockImplementation(async () =>
    Promise.resolve(new Response("orders\n", { headers: { "content-type": "text/csv" } })),
  );
  await api.exportDataset("sales", "orders", {});
  await api.exportDataset("sales", "orders", {}, true);
  const input = { app: "sales", dataset: "orders", inputs: {} };
  expect(fetched.mock.calls.map(([, init]) => init?.body)).toEqual([
    JSON.stringify(input),
    JSON.stringify({ ...input, pastLimit: true }),
  ]);
});

it("says a CSV cut at the usual time took too long, so the person can go on", async () => {
  const cutAfter = async (ms: number) => {
    const clock = spyOn(performance, "now").mockReturnValue(0);
    const body = new ReadableStream({
      pull: (stream) => {
        clock.mockReturnValue(ms);
        stream.error(new Error("cut"));
      },
    });
    const headers = { "content-type": "text/csv" };
    spyOn(globalThis, "fetch").mockResolvedValueOnce(new Response(body, { headers }));
    return api.exportDataset("sales", "orders", {}).catch((cause: unknown) => cause);
  };
  expect(await cutAfter(5 * 60_000)).toMatchObject({ code: "over_limit" });
  expect(await cutAfter(1000)).toMatchObject({ code: undefined });
});
