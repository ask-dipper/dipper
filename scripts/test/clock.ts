// Some tests advance timers between promise callbacks, or fake only selected timers.
import { jest, spyOn, vi } from "bun:test";
import { install, type Clock, type Config } from "@sinonjs/fake-timers";
import { stubGlobal } from "./stubs.ts";

let active: Clock | undefined;

export function restoreClock(): void {
  active?.uninstall();
  active = undefined;
}

export function fakeTimers(options: Config = {}): Clock {
  restoreClock();
  active = install({
    now: Date.now(),
    toFake: ["Date", "setTimeout", "clearTimeout", "setInterval", "clearInterval"],
    ...options,
  });
  // Testing Library sees the clock on setTimeout and asks Jest to advance it.
  // Its CommonJS waitFor reads jest from the global scope, outside Bun's module bindings.
  stubGlobal("jest", jest);
  const timer = active;
  spyOn(jest, "advanceTimersByTime").mockImplementation((ms) => {
    timer.tick(ms);
    return vi;
  });
  return active;
}

export function currentClock(): Clock {
  if (active === undefined) {
    throw new Error("Call fakeTimers() before advancing time.");
  }
  return active;
}
