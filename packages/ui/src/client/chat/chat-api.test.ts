import { beforeEach, afterEach, expect, it, vi } from "bun:test";
import { rejectionOf } from "../../../../../scripts/test/rejection.ts";
import { eventually } from "../../../../../scripts/test/eventually.ts";
import { stubGlobal } from "../../../../../scripts/test/stubs.ts";
import * as signIn from "../states/sign-in-ended.ts";
import { clearSignedOut, reportSignedOut } from "../states/sign-in-ended.ts";
import { chatApi } from "./chat-api.ts";

beforeEach(() => {
  vi.spyOn(signIn, "reportSignedOut");
});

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
    stubGlobal("EventSource", ClosedSource);
    const fetch = vi.fn(async () => Promise.resolve(new Response(null, { status })));
    stubGlobal("fetch", fetch);
    const onDrop = vi.fn();
    const close = chatApi.watch("chat-id", { onDrop, onOpen: vi.fn(), onEvent: vi.fn() });
    await eventually(() => {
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
  stubGlobal("fetch", fetch);
  await chatApi.setSpeed("chat-id", "ultrafast");
  expect(fetch).toHaveBeenCalledWith(
    "/api/chat/conversations/chat-id",
    expect.objectContaining({ method: "PATCH", body: '{"speed":"ultrafast"}' }),
  );
});

it("patches the selected conversation to update thinking level", async () => {
  const fetch = vi.fn(async () => Promise.resolve(Response.json({ ok: true, result: null })));
  stubGlobal("fetch", fetch);
  await chatApi.setThinking("chat-id", "medium");
  expect(fetch).toHaveBeenCalledWith(
    "/api/chat/conversations/chat-id",
    expect.objectContaining({ method: "PATCH", body: '{"thinking":"medium"}' }),
  );
});

it("patches the selected conversation to change its approval mode", async () => {
  const fetch = vi.fn(async () => Promise.resolve(Response.json({ ok: true, result: null })));
  stubGlobal("fetch", fetch);
  await chatApi.setApproval("chat-id", "all");
  expect(fetch).toHaveBeenCalledWith(
    "/api/chat/conversations/chat-id",
    expect.objectContaining({ method: "PATCH", body: '{"approval":"all"}' }),
  );
});

it("reads the chat's status once for everything that asks, and again after a failed read", async () => {
  // This module caches the first successful response for the life of the page.
  Reflect.deleteProperty(require.cache, require.resolve("./chat-api.ts"));
  const { chatApi: fresh } = await import("./chat-api.ts");
  const status = { available: true, images: true, speeds: ["standard", "fast"] };
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(new Response(null, { status: 500 }))
    .mockImplementation(async () => Promise.resolve(Response.json({ ok: true, result: status })));
  stubGlobal("fetch", fetch);
  expect(await rejectionOf(fresh.available())).toBeInstanceOf(Error);
  expect(await Promise.all([fresh.available(), fresh.images(), fresh.speeds()])).toEqual([
    true,
    true,
    ["standard", "fast"],
  ]);
  await fresh.available();
  expect(fetch).toHaveBeenCalledTimes(2);
});
