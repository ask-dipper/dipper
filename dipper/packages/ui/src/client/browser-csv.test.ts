import { afterEach, expect, it, vi } from "bun:test";
import { rejects } from "node:assert/strict";
import { browserCsv } from "./browser-csv.ts";
import { offerDownload } from "./components/kinds/custom/offer.ts";

afterEach(() => {
  vi.restoreAllMocks();
});

it("sends only metadata and never builds either CSV on audit failure", async () => {
  const sent: unknown[] = [];
  vi.spyOn(globalThis, "fetch").mockImplementation(
    Object.assign(
      async (url: unknown, init?: RequestInit) => {
        sent.push([url, typeof init?.body === "string" ? JSON.parse(init.body) : null]);
        return Promise.resolve(
          Response.json({ ok: false, error: { code: "upstream", message: "Audit unavailable" } }),
        );
      },
      { preconnect: () => undefined },
    ),
  );
  const answer = { conversation: "1", call: "chart" };
  let built = false;
  await rejects(
    browserCsv(answer, 2, "private.csv", () => {
      built = true;
      return "data";
    }),
    /Audit unavailable/,
  );
  expect(built).toBe(false);
  const card = { app: "sales", component: "ring", draft: false, revision: "b".repeat(64) };
  const download = offerDownload(
    { name: "private", columns: ["secret"], rows: [{ secret: 1234 }] },
    card,
  );
  if (!download) {
    throw new Error("Expected a custom CSV");
  }
  await rejects(download.run(), /Audit unavailable/);
  expect(sent).toEqual([
    ["/api/commands/export.browser", { ...answer, rows: 2 }],
    ["/api/commands/export.browser", { ...card, rows: 1 }],
  ]);
});
