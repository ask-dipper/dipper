// The web server's timers: which passes they make as they start, and that they stop with the server.
import { expect, it } from "bun:test";
import type { PassName } from "@dipper/core";
import { startTimers } from "./timers.ts";

it("makes each pass the process can make as it starts, deleting old runs before alerts", async () => {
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
  expect(made.indexOf("retention")).toBeLessThan(made.indexOf("alerts"));
  await Promise.all(stops.map(async (stop) => stop()));
  expect(signals.every((signal) => signal?.aborted === true)).toBe(true);
});
