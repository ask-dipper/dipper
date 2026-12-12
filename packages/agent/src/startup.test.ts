import { expect, it } from "bun:test";

it("lets a server without chat import the API and its errors without starting Pi", async () => {
  const { ConversationNotFound, openAgent } = await import("./index.ts");
  expect(openAgent).toBeTypeOf("function");
  expect(new ConversationNotFound("missing")).toBeInstanceOf(Error);
  expect(Object.hasOwn(require.cache, require.resolve("@earendil-works/pi-durable"))).toBe(false);
});
