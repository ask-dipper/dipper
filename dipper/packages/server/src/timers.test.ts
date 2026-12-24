// The web server's timers: which passes they make as they start, and that they stop with the server.
import { expect, it, spyOn } from "bun:test";
import type { PassName } from "@dipper/core";
import { startTimers } from "./timers.ts";

it("makes each pass the process can make as it starts", async () => {
  const made: PassName[] = [];
  const signals: (AbortSignal | undefined)[] = [];
  const schedule = {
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
    "alerts",
    "retention",
    "routines",
    "summaries",
    "trim_builds",
    "usage_rollup",
  ]);
  await Promise.all(stops.map(async (stop) => stop()));
  expect(signals.every((signal) => signal?.aborted === true)).toBe(true);
});

it("deletes old runs each minute while a long pass over the alerts goes on", async () => {
  const ticks: (() => void)[] = [];
  const timers = spyOn(globalThis, "setInterval").mockImplementation((tick: () => void) => {
    ticks.push(tick);
    return setTimeout(() => undefined, 0);
  });
  const alerts = Promise.withResolvers<undefined>();
  const made: PassName[] = [];
  const stops = startTimers(
    {
      canMake: (pass) => pass === "alerts" || pass === "retention",
      onTimer: async (pass) => {
        made.push(pass);
        if (pass === "alerts") {
          await alerts.promise;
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
    expect(made.filter((pass) => pass === "alerts")).toHaveLength(1);
  } finally {
    timers.mockRestore();
    alerts.resolve(undefined);
    await Promise.all(stops.map(async (stop) => stop()));
  }
});
