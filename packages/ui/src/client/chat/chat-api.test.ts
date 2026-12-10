import { afterEach, expect, it, vi } from "vitest";
import { clearSignedOut, reportSignedOut } from "../states/sign-in-ended.ts";
import { chatApi } from "./chat-api.ts";

vi.mock("../states/sign-in-ended.ts", { spy: true });

afterEach(() => {
  clearSignedOut();
});

class ClosedSource {
  static readonly CLOSED = 2;
  readonly readyState = ClosedSource.CLOSED;
  onerror?: () => void;

  constructor() {
    queueMicrotask(() => this.onerror?.());
  }

  close = vi.fn();
}

it.each([401, 500])(
  "checks why a stream closed and reports only an expired sign-in (%i)",
  async (status) => {
    vi.stubGlobal("EventSource", ClosedSource);
    const fetch = vi.fn(async () => Promise.resolve(new Response(null, { status })));
    vi.stubGlobal("fetch", fetch);
    const onDrop = vi.fn();
    const close = chatApi.watch("chat-id", { onDrop, onOpen: vi.fn(), onEvent: vi.fn() });
    await vi.waitFor(() => {
      expect(onDrop).toHaveBeenCalledWith(true);
      expect(fetch).toHaveBeenCalledWith(
        "/api/chat/conversations/chat-id/events",
        expect.objectContaining({ method: "HEAD" }),
      );
    });
    expect(reportSignedOut).toHaveBeenCalledTimes(status === 401 ? 1 : 0);
    close();
  },
);

it("patches the selected conversation to update its speed", async () => {
  const fetch = vi.fn(async () => Promise.resolve(Response.json({ ok: true, result: null })));
  vi.stubGlobal("fetch", fetch);
  await chatApi.setSpeed("chat-id", "ultrafast");
  expect(fetch).toHaveBeenCalledWith(
    "/api/chat/conversations/chat-id",
    expect.objectContaining({ method: "PATCH", body: '{"speed":"ultrafast"}' }),
  );
});

it("patches the selected conversation to update thinking level", async () => {
  const fetch = vi.fn(async () => Promise.resolve(Response.json({ ok: true, result: null })));
  vi.stubGlobal("fetch", fetch);
  await chatApi.setThinking("chat-id", "medium");
  expect(fetch).toHaveBeenCalledWith(
    "/api/chat/conversations/chat-id",
    expect.objectContaining({ method: "PATCH", body: '{"thinking":"medium"}' }),
  );
});

it("reads the chat's status once for everything that asks, and again after a failed read", async () => {
  vi.resetModules();
  const { chatApi: fresh } = await import("./chat-api.ts");
  const status = { available: true, images: true, speeds: ["standard", "fast"] };
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(new Response(null, { status: 500 }))
    .mockImplementation(async () => Promise.resolve(Response.json({ ok: true, result: status })));
  vi.stubGlobal("fetch", fetch);
  await expect(fresh.available()).rejects.toThrow();
  await expect(Promise.all([fresh.available(), fresh.images(), fresh.speeds()])).resolves.toEqual([
    true,
    true,
    ["standard", "fast"],
  ]);
  await fresh.available();
  expect(fetch).toHaveBeenCalledTimes(2);
});
