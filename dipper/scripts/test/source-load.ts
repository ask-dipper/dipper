// The command that reads a history load first checks the listed source job.
// A simulated history never gives a test permission to start or change that job.
import type { Context } from "@dipper/core";

export function listedSource(name: string): NonNullable<Context["loads"]> {
  function unavailable(): never {
    throw new Error("The synthetic source supports listing only.");
  }
  const source = {
    name,
    title: "Shop orders",
    location: "shop",
    byDay: true,
    settings: [],
    schedules: [],
  };
  return {
    list: async (_signal, only) =>
      Promise.resolve(only === undefined || only === name ? [source] : []),
    locations: unavailable,
    start: unavailable,
    switchSchedule: unavailable,
    reload: unavailable,
  };
}
