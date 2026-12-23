// The web server's timers: which passes they make and when, and that they stop with the server.
import { expect, it } from "bun:test";
import type { PassName } from "@dipper/core";
import { startTimers } from "./timers.ts";

type Tick = () => void;

/** A clock whose timers fire when the test says so. */
function handClock() {
  const ticks: Tick[] = [];
  return {
    ticks,
    clock: {
      now: () => new Date("2026-11-18T14:00:00.000Z"),
      every: (_ms: number, tick: Tick) => {
        ticks.push(tick);
        return () => undefined;
      },
    },
  };
}

it("makes each pass the process can make as it starts, deleting old runs before alerts", async () => {
  const made: PassName[] = [];
  const signals: (AbortSignal | undefined)[] = [];
  const { clock, ticks } = handClock();
  const stops = startTimers(
    {
      canMake: (pass) => pass !== "routines" && pass !== "summaries",
      onTimer: async (pass, { signal }) => {
        made.push(pass);
        signals.push(signal);
        return Promise.resolve({ pass, acted: 0, errors: [] });
      },
    },
    { clock },
  );
  await Bun.sleep(1);
  expect(made.toSorted()).toEqual([
    "alerts",
    "home_mirror",
    "retention",
    "trim_builds",
    "usage_rollup",
  ]);
  expect(made.indexOf("retention")).toBeLessThan(made.indexOf("alerts"));
  expect(ticks).toHaveLength(4);
  await Promise.all(stops.map(async (stop) => stop()));
  expect(signals.every((signal) => signal?.aborted === true)).toBe(true);
});
