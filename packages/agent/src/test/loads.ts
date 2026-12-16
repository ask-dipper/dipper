import type { Context } from "@dipper/core";
import { vi } from "bun:test";

/** One source load exposed by the synthetic Dagster connection. */
export function madeUpLoads(id = "run-1"): NonNullable<Context["loads"]> {
  return {
    list: vi
      .fn()
      .mockResolvedValue([
        {
          name: "shop_orders_load",
          title: "Shop orders",
          location: "shop",
          dataset: "orders",
          settings: [],
          schedules: [],
        },
      ]),
    locations: vi.fn(),
    start: vi.fn().mockResolvedValue({ id, status: "queued" }),
    switchSchedule: vi.fn(),
    reload: vi.fn(),
  };
}
