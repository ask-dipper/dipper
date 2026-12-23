import { vi } from "bun:test";
import type { ActiveRun, Runs } from "../loads/run-reader.ts";

/** Dagster's queued and running jobs, without starting a runner. */
export function runsWith(active: ActiveRun[]): Runs {
  return {
    active: vi.fn<Runs["active"]>().mockResolvedValue({ runs: active }),
    get: vi.fn<Runs["get"]>(),
    peek: vi.fn<Runs["peek"]>(),
    history: vi.fn<Runs["history"]>(),
    logs: vi.fn<Runs["logs"]>(),
    cancel: vi.fn<Runs["cancel"]>(),
  };
}
