import { getEventListeners } from "node:events";
import { expect, it } from "bun:test";
import { pause, runEnded } from "./waiting.ts";

it.each([
  ["queued", false],
  ["running", false],
  ["canceling", false],
  ["succeeded", true],
  ["failed", true],
  ["canceled", true],
] as const)("classifies %s for a run or history load", (status, ended) => {
  expect(runEnded({ status })).toBe(ended);
});

it("releases the abort listener after every polling delay", async () => {
  const { signal } = new AbortController();
  for (let count = 0; count < 60; count += 1) {
    await pause(0, signal);
    expect(getEventListeners(signal, "abort")).toHaveLength(0);
  }
});

it("ends a pending delay and subsequent delays on the same aborted signal", async () => {
  const controller = new AbortController();
  const pending = pause(60_000, controller.signal);
  expect(getEventListeners(controller.signal, "abort")).toHaveLength(1);
  controller.abort();
  await pending;
  await pause(60_000, controller.signal);
  expect(getEventListeners(controller.signal, "abort")).toHaveLength(0);
});
