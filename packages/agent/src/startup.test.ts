import { resolve } from "node:path";
import { contextFor } from "@dipper/core";
import { expect, it } from "bun:test";

it("lets a server without chat import the API and its errors without starting Pi", async () => {
  const { ConversationNotFound, openAgent } = await import("./index.ts");
  expect(openAgent).toBeTypeOf("function");
  expect(new ConversationNotFound("missing")).toBeInstanceOf(Error);
  expect(Object.hasOwn(require.cache, require.resolve("@earendil-works/pi-durable"))).toBe(false);
});

it("can supply a developer's workspace prompt without loading Pi Durable on the server", async () => {
  const { supportOperation } = await import("./index.ts");
  const context = await contextFor(
    { repoDir: resolve("fixtures/client"), cube: { apiUrl: "http://127.0.0.1:1", secret: "test" } },
    "support@dipper.dev",
    { name: "chat" },
  );
  expect(await supportOperation(context, "__prompt", {})).toHaveProperty("brand");
  expect(Object.hasOwn(require.cache, require.resolve("@earendil-works/pi-durable"))).toBe(false);
});
