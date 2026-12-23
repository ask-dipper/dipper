import { expect, it } from "bun:test";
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
