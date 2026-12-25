// What the scheduled passes keep: when each last started, ended, and failed, and who holds the
// lease on each (lease.ts). In the stack's Postgres (pass-sql.ts), or in memory where there is no
// database, when the one process running them is the only one there is.
import Type, { type Static } from "typebox";

const At = Type.Union([Type.String(), Type.Null()]);

/** One pass as it is kept. Times are ISO 8601 instants. */
export const PassRecord = Type.Object({
  pass: Type.String(),
  startedAt: Type.String(),
  endedAt: At,
  /** When the last pass that worked started, which says which day a daily one last covered. */
  succeededAt: At,
  actedAt: At,
  /** The kind of the last error, and when it was. */
  error: At,
  errorAt: At,
});
export type PassRecord = Static<typeof PassRecord>;

/** How a pass ended. */
export interface PassEnd {
  readonly startedAt: string;
  readonly endedAt: string;
  readonly ok: boolean;
  readonly acted: boolean;
  /** The kind of error, if anything in the pass failed. */
  readonly error: string | undefined;
}

export interface PassStore {
  /** Takes the lease for `ms`, unless another holder has it. Says whether it did. */
  readonly claim: (name: string, holder: string, ms: number) => Promise<boolean>;
  /** Holds on to a lease for `ms` more. Does nothing for one the holder no longer has. */
  readonly renew: (name: string, holder: string, ms: number) => Promise<void>;
  readonly release: (name: string, holder: string) => Promise<void>;
  /** The names of the leases held now. */
  readonly held: () => Promise<string[]>;
  readonly started: (pass: string, at: string) => Promise<void>;
  readonly ended: (pass: string, end: PassEnd) => Promise<void>;
  readonly list: () => Promise<PassRecord[]>;
}

type Leases = Pick<PassStore, "claim" | "renew" | "release" | "held">;

function memoryLeases(now: () => number): Leases {
  const leases = new Map<string, { readonly holder: string; readonly until: number }>();
  const holderOf = (name: string): string | undefined => {
    const lease = leases.get(name);
    return lease !== undefined && lease.until > now() ? lease.holder : undefined;
  };
  return {
    claim: async (name, holder, ms) => {
      const free = [undefined, holder].includes(holderOf(name));
      if (free) {
        leases.set(name, { holder, until: now() + ms });
      }
      return Promise.resolve(free);
    },
    renew: async (name, holder, ms) => {
      if (leases.get(name)?.holder === holder) {
        leases.set(name, { holder, until: now() + ms });
      }
      return Promise.resolve();
    },
    release: async (name, holder) => {
      if (leases.get(name)?.holder === holder) {
        leases.delete(name);
      }
      return Promise.resolve();
    },
    held: async () =>
      Promise.resolve([...leases.keys()].filter((name) => holderOf(name) !== undefined).toSorted()),
  };
}

/** Passes in memory. They last as long as the process. `now` tells when a lease ends. */
export function memoryPasses(now: () => number = Date.now): PassStore {
  const records = new Map<string, PassRecord>();
  const never = { endedAt: null, succeededAt: null, actedAt: null, error: null, errorAt: null };
  return {
    ...memoryLeases(now),
    started: async (pass, at) => {
      records.set(pass, { ...never, ...records.get(pass), pass, startedAt: at });
      return Promise.resolve();
    },
    ended: async (pass, { startedAt, endedAt, ok, acted, error }) => {
      records.set(pass, {
        ...never,
        ...records.get(pass),
        pass,
        startedAt,
        endedAt,
        ...(ok ? { succeededAt: startedAt } : {}),
        ...(acted ? { actedAt: startedAt } : {}),
        ...(error === undefined ? {} : { error, errorAt: endedAt }),
      });
      return Promise.resolve();
    },
    list: async () =>
      Promise.resolve([...records.values()].toSorted((a, b) => (a.pass < b.pass ? -1 : 1))),
  };
}
