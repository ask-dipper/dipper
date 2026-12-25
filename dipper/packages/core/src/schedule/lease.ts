// Runs work that no two processes may do at once, such as a pass over the alerts on the web
// server's timer and one a person asks for from the CLI. The lease is kept beside the passes and
// renewed while the work goes on, so one whose process died frees itself within two minutes.
import { randomUUID } from "node:crypto";
import type { PassStore } from "./pass-store.ts";

const LEASE_MS = 120_000;
const RENEW_MS = 30_000;

/** Runs the work if nobody else is doing it. Undefined when somebody is. */
export type Alone = <T>(
  name: string,
  work: () => Promise<T>,
) => Promise<{ readonly value: T } | undefined>;

/** Work done under a lease in the store. `report` is told of a lease that couldn't be kept. */
export function leases(store: PassStore, report: (error: unknown) => void): Alone {
  return async (name, work) => {
    const holder = randomUUID();
    if (!(await store.claim(name, holder, LEASE_MS))) {
      return undefined;
    }
    const renewing = setInterval(() => {
      store.renew(name, holder, LEASE_MS).catch(report);
    }, RENEW_MS);
    renewing.unref();
    try {
      return { value: await work() };
    } finally {
      clearInterval(renewing);
      // The work is done either way, and a lease that stays ends by itself.
      await store.release(name, holder).catch(report);
    }
  };
}
