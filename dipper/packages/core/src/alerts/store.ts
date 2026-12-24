// Where alerts and their runs live (concept/alerts.md): in the stack's Postgres beside the pins
// (sql.ts), or in memory where there is no database. Whoever starts a surface hands the store to
// commands.
import { isoInstant, memoryItemStore } from "../schedule/store.ts";
import type { Alert, AlertRun } from "./schema.ts";

/** An alert as it is written. Its newest run comes from its runs. */
export type StoredAlert = Omit<Alert, "lastRun">;

/** An alert's new state, and when it changed. */
type StateChange = Pick<StoredAlert, "state" | "pausedReason" | "updatedAt">;

/** Owners are emails in lowercase, and times are ISO 8601 instants. */
export interface AlertStore {
  readonly create: (alert: StoredAlert) => Promise<void>;
  readonly get: (id: string) => Promise<Alert | undefined>;
  /** One owner's alerts, or everyone's, in the order they were created. */
  readonly list: (owner?: string) => Promise<Alert[]>;
  /**
   * Writes the alert over the one with its id, if that was last changed at `prev`, so a change
   * made since it was read is kept. Resolves with whether it wrote.
   */
  readonly update: (alert: StoredAlert, prev: string) => Promise<boolean>;
  /** Sets only the alert's state, with the same condition and answer as `update`. */
  readonly setState: (id: string, change: StateChange, prev: string) => Promise<boolean>;
  /** Removes the alert and its runs, if there is one. */
  readonly remove: (id: string) => Promise<void>;
  readonly addRun: (id: string, run: AlertRun) => Promise<void>;
  /** The alert's runs, newest first, at most `limit`. */
  readonly runs: (id: string, limit: number) => Promise<AlertRun[]>;
  /** Removes every alert's runs from before the instant, and says how many. */
  readonly forgetRuns: (before: string) => Promise<number>;
}

type Runs = Pick<AlertStore, "addRun" | "runs" | "forgetRuns">;

/** The runs of the alerts in memory, kept only for an alert there is. */
function memoryRuns(runs: Map<string, AlertRun[]>, has: (id: string) => boolean): Runs {
  return {
    addRun: async (id, run) => {
      if (has(id)) {
        runs.set(id, [...(runs.get(id) ?? []), { ...run, at: isoInstant(run.at) }]);
      }
      return Promise.resolve();
    },
    runs: async (id, limit) => Promise.resolve((runs.get(id) ?? []).toReversed().slice(0, limit)),
    forgetRuns: async (before) => {
      let forgotten = 0;
      for (const [id, all] of runs) {
        const kept = all.filter(({ at }) => at >= isoInstant(before));
        forgotten += all.length - kept.length;
        runs.set(id, kept);
      }
      return Promise.resolve(forgotten);
    },
  };
}

function normalize(alert: StoredAlert): StoredAlert {
  return {
    ...alert,
    createdAt: isoInstant(alert.createdAt),
    updatedAt: isoInstant(alert.updatedAt),
  };
}

/** Alerts in memory. They last as long as the process. */
export function memoryAlerts(): AlertStore {
  const alerts = new Map<string, StoredAlert>();
  const runs = new Map<string, AlertRun[]>();
  const { listMatching, ...crud } = memoryItemStore<StoredAlert, Alert, StateChange>(alerts, {
    normalize,
    hydrate: (alert) => {
      const last = runs.get(alert.id)?.at(-1);
      return {
        ...alert,
        lastRun: last === undefined ? null : { at: last.at, outcome: last.outcome },
      };
    },
    onRemove: (id) => {
      runs.delete(id);
    },
  });
  return {
    ...crud,
    update: async (alert, prev) => {
      const unchanged = alerts.get(alert.id)?.updatedAt === isoInstant(prev);
      if (unchanged) {
        alerts.set(alert.id, normalize(alert));
      }
      return Promise.resolve(unchanged);
    },
    list: async (owner) => listMatching((alert) => owner === undefined || alert.owner === owner),
    ...memoryRuns(runs, (id) => alerts.has(id)),
  };
}
