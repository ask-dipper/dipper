// Opens the stores a surface hands to commands: in the stack's Postgres, or in memory where there
// is no database.
import { memoryFluency, sqlFluency } from "./access/fluency.ts";
import { sqlInbox } from "./inbox/sql.ts";
import { memoryInbox } from "./inbox/store.ts";
import { sqlCustomState } from "./apps/custom/state-sql.ts";
import { memoryCustomState } from "./apps/custom/state-store.ts";
import { memoryFeedback, sqlFeedback } from "./feedback/feedback.ts";
import { memoryHomeDesks, sqlHomeDesks } from "./home/desk-store.ts";
import { memoryNewsSent, sqlNewsSent, type NewsSent } from "./home/news-sent.ts";
import { memoryApprovals, sqlApprovals } from "./connections/approvals.ts";
import { memoryMcpChoices, sqlMcpChoices } from "./mcp/choices.ts";
import { memoryKeychain, sqlKeychain } from "./keychain/store.ts";
import { sqlEvents } from "./events/sql.ts";
import { memoryEvents } from "./events/store.ts";
import { sqlNotes } from "./notes/sql.ts";
import { sqlRoutines } from "./routines/sql.ts";
import { withRuns } from "./routines/history.ts";
import { memoryRoutines, type RoutineTable } from "./routines/store.ts";
import { sqlWork } from "./kernel/sql.ts";
import { memoryWork } from "./kernel/store.ts";
import { memoryPasses } from "./schedule/pass-store.ts";
import { sqlPasses } from "./schedule/pass-sql.ts";
import { memoryAudit } from "./usage/audit.ts";
import { sqlAudit } from "./usage/audit-sql.ts";
import { memoryOrigins, sqlOrigins, type OriginTable } from "./tasks/activity.ts";
import { memoryLedger, memoryUsage } from "./usage/memory.ts";
import { sqlLedger, sqlUsage } from "./usage/sql.ts";
import { usageLog, type LostEvents, type UsageStore } from "./usage/store.ts";
import { postgres } from "./db/postgres.ts";
import type { Sql } from "./db/sql.ts";
import { checkSchema, updateSchema, type SchemaUpdate } from "./tables/update.ts";
import type { Config } from "./config.ts";
import { CommandError } from "./errors.ts";
import type { OpenStores, Stores } from "./store-types.ts";

/** Told of a failure nothing waits on: lost usage events, or a dropped idle connection. */
type Report = (error: unknown, lost?: LostEvents) => void;

/** The tables behind a surface's stores. */
type DomainStores = Omit<Stores, "usage" | "origins" | "homeMirror" | "routines"> & {
  readonly news: NewsSent;
  readonly origins: OriginTable;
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
    routines: { ...withRuns(rest.routines, rest.work), inbox: rest.inbox },
    rollUp: async (today) => {
      await Promise.all([usage.rollUp(today), rest.origins.rollUp(today)]);
    },
    settled: log.settled,
    close: async () => {
      await log.settled();
      await options.close?.();
    },
  };
}

/** Process stores. Only tests may authorize actions against memory. */
export function memoryStores(
  report: Report,
  options: { readonly testAudit?: boolean } = {},
): OpenStores {
  const inbox = memoryInbox();
  return opened(
    {
      usage: memoryUsage(),
      origins: memoryOrigins(),
      ...(options.testAudit === true ? { audit: memoryAudit() } : {}),
      homeDesks: memoryHomeDesks(),
      events: memoryEvents(),
      ledger: memoryLedger(),
      feedback: memoryFeedback(),
      inbox,
      routines: memoryRoutines(),
      passes: memoryPasses(),
      news: memoryNewsSent(),
      work: memoryWork(),
      fluency: memoryFluency(),
      mcpChoices: memoryMcpChoices(),
      functionApprovals: memoryApprovals(),
      keychain: memoryKeychain(),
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
  /** The most connections to open at a time, for a thread that is one of several. */
  readonly connections?: number;
}

/**
 * Stores over the database. Rejects if it can't be reached, or is behind the code and isn't to
 * update it, or can't update it, having let go of the database.
 */
async function sqlStores(
  sql: Sql & { readonly close: () => Promise<void> },
  report: Report,
  { makeTables = false }: DatabaseOptions = {},
): Promise<OpenStores> {
  try {
    await (makeTables ? updateSchema(sql) : checkSchema(sql));
  } catch (error) {
    await sql.close();
    throw error;
  }
  return opened(
    {
      usage: sqlUsage(sql),
      origins: sqlOrigins(sql, report),
      audit: sqlAudit(sql),
      notes: sqlNotes(sql),
      events: sqlEvents(sql),
      homeDesks: sqlHomeDesks(sql),
      ledger: sqlLedger(sql),
      feedback: sqlFeedback(sql),
      inbox: sqlInbox(sql),
      routines: sqlRoutines(sql),
      passes: sqlPasses(sql),
      news: sqlNewsSent(sql),
      work: sqlWork(sql),
      fluency: sqlFluency(sql),
      mcpChoices: sqlMcpChoices(sql),
      functionApprovals: sqlApprovals(sql),
      keychain: sqlKeychain(sql),
      customState: sqlCustomState(sql),
    },
    { report, close: sql.close },
  );
}

/** Stores in the stack's Postgres, which sign-in uses too (sqlStores). */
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
  { databaseUrl }: Pick<Config, "databaseUrl">,
  report: Report,
): (() => Promise<SchemaUpdate>) | undefined {
  if (databaseUrl === undefined) {
    return undefined;
  }
  return async () => {
    const sql = postgres(databaseUrl, report);
    try {
      return await updateSchema(sql);
    } catch (error) {
      const why = error instanceof Error ? error.message : "";
      throw new CommandError("upstream", `The database couldn't be updated. ${why}`.trim());
    } finally {
      await sql.close();
    }
  };
}
