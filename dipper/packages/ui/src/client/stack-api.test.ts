import { expect, it } from "bun:test";
import { Value } from "typebox/value";
import { stackCommands } from "./stack-api.ts";

it("stops reading a load's history when its reader goes away", async () => {
  const { signal } = new AbortController();
  const stopped = new Error("stopped");
  const seen: (AbortSignal | undefined)[] = [];
  const api = stackCommands(async (_name, _input, _output, given) => {
    seen.push(given);
    return Promise.reject(stopped);
  });

  // The Data health page passes the signal through a wider type, so dropping it still type-checks.
  expect(await api.loadHistory("shopify", signal).catch((error: unknown) => error)).toBe(stopped);
  expect(seen).toEqual([signal]);
});

it("tells an admin what a removal couldn't end, though the person is gone", async () => {
  const remove = async (left: object) =>
    stackCommands(async (_name, _input, output) =>
      Promise.resolve(Value.Parse(output, { results: [], ...left })),
    ).removePerson("sam@acme.com");
  await remove({});
  const said = remove({ sharedChats: "Chats remain." });
  expect(await said.catch((error: unknown) => String(error))).toBe(
    "ApiError: sam@acme.com was removed. Chats remain.",
  );
});
