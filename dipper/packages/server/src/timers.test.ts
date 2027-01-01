// The web server's timers: which passes they make as they start, and that they stop with the server.
import { expect, it } from "bun:test";
import type { PassName } from "@dipper/core";
import { startTimers } from "./timers.ts";

/** A loop over work that waits, which says when it was stopped. */
const loop = (stopped: () => void = () => undefined) => ({
  stop: async () => {
    stopped();
    return Promise.resolve();
  },
});

it("makes each pass the process can make as it starts", async () => {
  const made: PassName[] = [];
  const signals: (AbortSignal | undefined)[] = [];
  let stopped = 0;
  const schedule = {
    startWork: () => loop(() => (stopped += 1)),
    canMake: (pass: PassName) => pass !== "home_mirror",
    onTimer: async (pass: PassName, { signal }: { readonly signal?: AbortSignal | undefined }) => {
      made.push(pass);
      signals.push(signal);
      return pass === "retention"
        ? Promise.reject(new Error("the database is away"))
        : Promise.resolve({ pass, acted: 0, errors: [] });
    },
  };
  const stops = startTimers(schedule, undefined);
  await Bun.sleep(1);
  expect(made.toSorted()).toEqual([
    "checks",
    "news",
    "retention",
    "routines",
    "summaries",
    "trim_builds",
    "usage_rollup",
    "work",
  ]);
  await Promise.all(stops.map(async (stop) => stop()));
  expect(stopped).toBe(1);
  expect(signals.every((signal) => signal?.aborted === true)).toBe(true);
});
