// Opens the stores a surface hands to commands: in the stack's Postgres, or in memory where there
// is no database.
import { sqlInbox } from "./inbox/sql.ts";
import { memoryInbox } from "./inbox/store.ts";
import { sqlAlerts } from "./alerts/sql.ts";
import { withAlertRuns } from "./alerts/history.ts";
import { memoryAlerts, type AlertTable } from "./alerts/store.ts";
import { sqlCustomState } from "./apps/custom/state-sql.ts";
import { memoryCustomState } from "./apps/custom/state-store.ts";
import { memoryFeedback, sqlFeedback } from "./feedback/feedback.ts";
import { memoryHomeDesks, sqlHomeDesks } from "./home/desk-store.ts";
import { memoryHomeOffers, sqlHomeOffers } from "./home/offer-store.ts";
import { memoryMcpChoices, sqlMcpChoices } from "./mcp/choices.ts";
import { memoryMcpVault, sqlMcpVault } from "./mcp/vault.ts";
import { sqlRoutines } from "./routines/sql.ts";
import { withRuns } from "./routines/history.ts";
import { memoryRoutines, type RoutineTable } from "./routines/store.ts";
import { sqlWork } from "./kernel/sql.ts";
import { memoryWork } from "./kernel/store.ts";
import { memoryOrders, sqlOrders } from "./orders/store.ts";
import { memoryPasses } from "./schedule/pass-store.ts";
import { sqlPasses } from "./schedule/pass-sql.ts";
import { memoryLedger, memoryUsage } from "./usage/memory.ts";
import { sqlLedger, sqlUsage } from "./usage/sql.ts";
import { usageLog, type LostEvents, type UsageStore } from "./usage/store.ts";
import { postgres } from "./db/postgres.ts";
import type { Sql } from "./db/sql.ts";
import { checkSchema, updateSchema, type SchemaUpdate } from "./tables/update.ts";
import type { Config } from "./config.ts";
import { readClientConfig } from "./client-config/file.ts";
import { CommandError } from "./errors.ts";
import type { OpenStores, Stores } from "./store-types.ts";

/** Told of a failure nothing waits on: lost usage events, or a dropped idle connection. */
type Report = (error: unknown, lost?: LostEvents) => void;

/** The tables behind a surface's stores. */
type DomainStores = Omit<Stores, "usage" | "homeMirror" | "alerts" | "routines"> & {
  readonly alerts: AlertTable;
  readonly usage: UsageStore;
  readonly routines: RoutineTable;
};

function opened(
  { usage, ...rest }: DomainStores,
  options: { readonly report: Report; readonly close?: () => Promise<void> },
): OpenStores {
  const log = usageLog(usage, options.report);
  return {
    usage: log,
    ...rest,
    alerts: withAlertRuns(rest.alerts, rest.work),
    routines: { ...withRuns(rest.routines, rest.work), inbox: rest.inbox },
    rollUp: usage.rollUp,
    settled: log.settled,
    close: async () => {
      await log.settled();
      await options.close?.();
    },
  };
}

/** Stores that last as long as the process, for a web server with no database, and for tests. */
export function memoryStores(report: Report): OpenStores {
  const inbox = memoryInbox();
  return opened(
    {
      usage: memoryUsage(),
      homeDesks: memoryHomeDesks(),
      homeOffers: memoryHomeOffers(),
      ledger: memoryLedger(),
      feedback: memoryFeedback(),
      alerts: memoryAlerts(),
      inbox,
      routines: memoryRoutines(inbox.keepSenders),
      passes: memoryPasses(),
      work: memoryWork(),
      orders: memoryOrders(),
      mcpChoices: memoryMcpChoices(),
      mcpVault: memoryMcpVault(),
      customState: memoryCustomState(),
    },
    { report },
  );
}

/** How a process opens the stores over a database. */
export interface DatabaseOptions {
  /**
   * Whether to apply the schema changes the database lacks (tables/changes.ts). The web server does,
   * once as it starts. The CLI opens the stores for each command, so it only checks that the
   * database isn't behind, and stack.migrate applies them (storeMigration).
   */
  readonly makeTables?: boolean;
  /** The workspace whose default numbers are applied during the Home upgrade. */
  readonly repoDir?: string;
  /** The most connections to open at a time, for a thread that is one of several. */
  readonly connections?: number;
}

/** Only a saved pin or date without a metric selection needs workspace defaults. */
async function upgrade(sql: Sql, repoDir: string | undefined): Promise<SchemaUpdate> {
  const defaults =
    repoDir === undefined ? undefined : async () => (await readClientConfig(repoDir)).homeMetrics;
  return updateSchema(sql, undefined, defaults);
}

/**
 * Stores over the database. Rejects if it can't be reached, or is behind the code and isn't to
 * update it, or can't update it, having let go of the database.
 */
async function sqlStores(
  sql: Sql & { readonly close: () => Promise<void> },
  report: Report,
  { makeTables = false, repoDir }: DatabaseOptions = {},
): Promise<OpenStores> {
  try {
    await (makeTables ? upgrade(sql, repoDir) : checkSchema(sql));
  } catch (error) {
    await sql.close();
    throw error;
  }
  return opened(
    {
      usage: sqlUsage(sql),
      homeDesks: sqlHomeDesks(sql),
      homeOffers: sqlHomeOffers(sql),
      ledger: sqlLedger(sql),
      feedback: sqlFeedback(sql),
      alerts: sqlAlerts(sql),
      inbox: sqlInbox(sql),
      routines: sqlRoutines(sql),
      passes: sqlPasses(sql),
      work: sqlWork(sql),
      orders: sqlOrders(sql),
      mcpChoices: sqlMcpChoices(sql),
      mcpVault: sqlMcpVault(sql),
      customState: sqlCustomState(sql),
    },
    { report, close: sql.close },
  );
}

/** Stores in the stack's Postgres, the database sign-in uses (sqlStores). */
export async function postgresStores(
  databaseUrl: string,
  report: Report,
  options: DatabaseOptions = {},
): Promise<OpenStores> {
  return sqlStores(postgres(databaseUrl, report, options.connections), report, options);
}

/**
 * What stack.migrate runs: applies the schema changes the database lacks, then lets go of it. It
 * opens the database itself, so it works where the stores can't be opened yet. Undefined without
 * a database.
 */
export function storeMigration(
  { auth, repoDir }: Pick<Config, "auth"> & Partial<Pick<Config, "repoDir">>,
  report: Report,
): (() => Promise<SchemaUpdate>) | undefined {
  if (auth === undefined) {
    return undefined;
  }
  return async () => {
    const sql = postgres(auth.databaseUrl, report);
    try {
      return await upgrade(sql, repoDir);
    } catch (error) {
      const why = error instanceof Error ? error.message : "";
      throw new CommandError("upstream", `The database couldn't be updated. ${why}`.trim());
    } finally {
      await sql.close();
    }
  };
}
