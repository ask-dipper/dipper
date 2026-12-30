// The web server's timers: which passes they make as they start, and that they stop with the server.
import { expect, it, spyOn } from "bun:test";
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
    "suggestions",
    "summaries",
    "trim_builds",
    "usage_rollup",
    "work",
  ]);
  await Promise.all(stops.map(async (stop) => stop()));
  expect(stopped).toBe(1);
  expect(signals.every((signal) => signal?.aborted === true)).toBe(true);
});

it("deletes old runs each minute while a long pass over the checks goes on", async () => {
  const ticks: (() => void)[] = [];
  const timers = spyOn(globalThis, "setInterval").mockImplementation((tick: () => void) => {
    ticks.push(tick);
    return setTimeout(() => undefined, 0);
  });
  const checks = Promise.withResolvers<undefined>();
  const made: PassName[] = [];
  const stops = startTimers(
    {
      startWork: () => loop(),
      canMake: (pass) => pass === "checks" || pass === "retention",
      onTimer: async (pass) => {
        made.push(pass);
        if (pass === "checks") {
          await checks.promise;
        }
        return { pass, acted: 0, errors: [] };
      },
    },
    undefined,
  );
  try {
    await Bun.sleep(1);
    for (const tick of ticks) {
      tick();
    }
    expect(made.filter((pass) => pass === "retention")).toHaveLength(2);
    expect(made.filter((pass) => pass === "checks")).toHaveLength(1);
  } finally {
    timers.mockRestore();
    checks.resolve(undefined);
    await Promise.all(stops.map(async (stop) => stop()));
  }
});
