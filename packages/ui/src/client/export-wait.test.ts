// How long the page waits for a picture or PDF, which the server draws in a browser that one
// person's files take turns for.
import { afterEach, expect, it, vi } from "bun:test";
import { RENDER_LIMIT_MS } from "@dipper/core/browser";
import { api } from "./api.ts";
import { chatApi } from "./chat/chat-api.ts";

const FILE = { filename: "sales.png", type: "image/png", base64: "aGk=" } as const;

/** Answers every request with the file, and says how long the page gave the server for each. */
function fileServer(): { readonly asked: string[]; readonly waits: number[] } {
  const asked: string[] = [];
  const waits: number[] = [];
  vi.spyOn(AbortSignal, "timeout").mockImplementation((ms) => {
    waits.push(ms);
    return new AbortController().signal;
  });
  vi.spyOn(globalThis, "fetch").mockImplementation(
    Object.assign(
      async (path: unknown) => {
        asked.push(String(path));
        return Promise.resolve(Response.json({ ok: true, result: FILE }));
      },
      { preconnect: () => undefined },
    ),
  );
  return { asked, waits };
}

afterEach(() => {
  vi.restoreAllMocks();
});

it("waits for a file as long as the server may take, in line and then drawing it", async () => {
  const { asked, waits } = fileServer();
  expect(await api.exportApp({ app: "sales", inputs: {}, format: "png" })).toEqual(FILE);
  expect(await chatApi.answerPng("12", "call/1")).toEqual(FILE);
  expect(asked).toEqual([
    "/api/commands/export.app",
    "/api/chat/conversations/12/answers/call%2F1/png",
  ]);
  expect(waits).toHaveLength(2);
  for (const wait of waits) {
    expect(wait).toBeGreaterThan(RENDER_LIMIT_MS);
  }
});
