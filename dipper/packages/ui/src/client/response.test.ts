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
