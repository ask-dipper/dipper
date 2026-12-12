import { expect, it, vi } from "vitest";

const runtime = vi.hoisted(() => ({ loaded: false }));
vi.mock(import("@earendil-works/pi-durable"), async (original) => {
  runtime.loaded = true;
  return original();
});

it("lets a server without chat import the API and its errors without starting Pi", async () => {
  const { ConversationNotFound, openAgent } = await import("./index.ts");
  expect(openAgent).toBeTypeOf("function");
  expect(new ConversationNotFound("missing")).toBeInstanceOf(Error);
  expect(runtime.loaded).toBe(false);
});
