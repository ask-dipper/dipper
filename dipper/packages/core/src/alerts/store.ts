// Where alerts live (concept/alerts.md): in the stack's Postgres beside the pins (sql.ts), or in
// memory where there is no database. The kernel keeps their runs (history.ts). Whoever starts a
// surface hands the store to commands.
import { isoInstant, memoryItemStore } from "../schedule/store.ts";
import type { Alert, AlertRun, StoredAlert } from "./schema.ts";

/** An alert's new state, and when it changed. */
type StateChange = Pick<StoredAlert, "state" | "pausedReason" | "updatedAt">;

/** Owners are emails in lowercase, and times are ISO 8601 instants. */
export interface AlertStore {
  readonly create: (alert: StoredAlert) => Promise<void>;
  readonly get: (id: string) => Promise<Alert | undefined>;
  /** One owner's alerts, or everyone's, in the order they were created. */
  readonly list: (owner?: string) => Promise<Alert[]>;
  /** Writes the alert over the one with its id. */
  readonly update: (alert: StoredAlert) => Promise<void>;
  /**
   * Sets only the alert's state, and only if the alert was last changed at `prev`, so a change
   * made since it was read is kept. Resolves with whether it wrote.
   */
  readonly setState: (id: string, change: StateChange, prev: string) => Promise<boolean>;
  /** Removes the alert, if there is one. */
  readonly remove: (id: string) => Promise<void>;
  /** The alert's runs, newest first, at most `limit`. */
  readonly runs: (id: string, limit: number) => Promise<AlertRun[]>;
  /** Deletes old runs from the table that they were kept in before the kernel had them. */
  readonly forgetCopied: (before: string) => Promise<number>;
}

/** The alerts alone, without their runs. */
export interface AlertTable extends Omit<AlertStore, "get" | "list" | "runs"> {
  readonly get: (id: string) => Promise<StoredAlert | undefined>;
  readonly list: (owner?: string) => Promise<StoredAlert[]>;
}

function normalize(alert: StoredAlert): StoredAlert {
  return {
    ...alert,
    createdAt: isoInstant(alert.createdAt),
    updatedAt: isoInstant(alert.updatedAt),
  };
}

/** Alerts in memory. They last as long as the process. */
export function memoryAlerts(): AlertTable {
  const alerts = new Map<string, StoredAlert>();
  const { listMatching, ...crud } = memoryItemStore<StoredAlert, StoredAlert, StateChange>(alerts, {
    normalize,
    hydrate: (alert) => alert,
  });
  return {
    ...crud,
    update: async (alert) => {
      if (alerts.has(alert.id)) {
        alerts.set(alert.id, normalize(alert));
      }
      return Promise.resolve();
    },
    list: async (owner) => listMatching((alert) => owner === undefined || alert.owner === owner),
    forgetCopied: async () => Promise.resolve(0),
  };
}
