// Usage events, their daily totals, and the usage ledger in the stack's Postgres
// (concept/measurement.md#usage-events). Written against the one call it needs of a database, so
// only db/postgres.ts knows the driver.
import Type from "typebox";
import { instant, rowsOf, type Queries, type Sql } from "../db/sql.ts";
import { DailyTotal, OPEN_COMMAND, RecentApp } from "./events.ts";
import { Activity } from "./activity.ts";
import { SubjectRef } from "../repo/subject.ts";
import {
  bookedAround,
  bookedFor,
  LedgerTotals,
  PersonSpend,
  type LedgerRun,
  type UsageLedger,
} from "./ledger.ts";
import { firstNamedDay, startOf } from "./rollup.ts";
import type { UsageStore } from "./store.ts";

/** A UTC day of usage_event, to group by. Filters compare `at` itself, so its index serves them. */
const DAY = "(at AT TIME ZONE 'UTC')::date";

/** One array per column, so any number of events is the same statement. */
const INSERT = `INSERT INTO usage_event (at, command, person, surface, app, ms, ok, activity)
  SELECT * FROM unnest($1::timestamptz[], $2::text[], $3::text[], $4::text[], $5::text[],
    $6::int[], $7::boolean[], $8::jsonb[])`;

const Opening = Type.Object({
  ...RecentApp.properties,
  subject: Type.Union([SubjectRef, Type.Null()]),
});
const OPENED = `SELECT app AS id, ${instant("max(at)")} AS "openedAt", activity->'subject' AS subject
  FROM usage_event
  WHERE person = $1 AND at >= $2 AND command = $3 AND ok AND app IS NOT NULL
    AND activity->>'principalId' IS NOT DISTINCT FROM $4::text
  GROUP BY app, activity->'subject'
  ORDER BY max(at) DESC, app COLLATE "C"`;

const ActivityRow = Type.Object({
  at: Type.String(),
  command: Type.String(),
  person: Type.String(),
  surface: Type.Enum(["cli", "mcp", "web", "chat", "schedule", "sandbox"]),
  app: Type.Union([Type.String(), Type.Null()]),
  activity: Type.Union([Activity, Type.Null()]),
});
const RECENT_ACTIVITY = `SELECT ${instant("at")} AS at, command, person, surface, app, activity
  FROM usage_event
  WHERE person = $1 AND at >= $2::timestamptz AND ok
    AND activity->>'principalId' IS NOT DISTINCT FROM $3::text
  ORDER BY at ASC`;

const RefreshRow = Type.Object({
  at: Type.String(),
  person: Type.String(),
  surface: Type.Enum(["cli", "mcp", "web", "chat", "schedule", "sandbox"]),
  app: Type.Union([Type.String(), Type.Null()]),
  activity: Type.Union([Activity, Type.Null()]),
});
const REFRESHES = `SELECT ${instant("at")} AS at, person, surface, app, activity
  FROM usage_event
  WHERE person = $1 AND at >= $2::timestamptz AND command = 'analysis.run' AND ok
    AND activity->>'principalId' IS NOT DISTINCT FROM $3::text
  ORDER BY at ASC`;

/** The newest day the totals hold, where the next run starts (sqlUsage). */
const NEWEST = `SELECT to_char(max(day), 'YYYY-MM-DD') AS day FROM usage_daily`;

/**
 * Counts each day from $1 up to $2 again from all its events, so a rerun changes nothing, a
 * night that failed loses nothing, and events only go once their whole day is counted. The bounds
 * are instants, so the index on `at` finds the events.
 */
const TOTAL = `INSERT INTO usage_daily (day, command, surface, app, calls, failures, people, requests)
  SELECT ${DAY}, command, surface, coalesce(app, ''), count(*)::int,
    (count(*) FILTER (WHERE NOT ok))::int, count(DISTINCT person)::int,
    CASE WHEN bool_and(activity->>'rootId' IS NOT NULL)
      THEN count(DISTINCT activity->>'rootId')::int END
  FROM usage_event
  WHERE at >= $1::timestamptz AND at < $2::timestamptz
  GROUP BY 1, 2, 3, 4
  ON CONFLICT (day, command, surface, app) DO UPDATE
    SET calls = EXCLUDED.calls, failures = EXCLUDED.failures, people = EXCLUDED.people,
      requests = EXCLUDED.requests`;

/** Whole days only, each already counted by this run or an earlier one. */
const FORGET = `DELETE FROM usage_event WHERE at < $1::timestamptz`;

const Newest = Type.Object({ day: Type.Union([Type.String(), Type.Null()]) });

const TOTALS = `SELECT to_char(day, 'YYYY-MM-DD') AS day, command, surface, app, calls, failures, people, requests
  FROM usage_daily
  WHERE day >= $1::date AND day < $2::date
  ORDER BY day, command COLLATE "C", surface COLLATE "C", app COLLATE "C"`;

/** Reads the daily totals the nightly rollup keeps. */
export async function readTotals(sql: Sql, from: string, to: string): Promise<DailyTotal[]> {
  return rowsOf(DailyTotal, (await sql.query(TOTALS, [from, to])).rows);
}

/**
 * How long a write of usage events may take. The next one waits for it, and so does a server that
 * is stopping, so one that a lost connection never answers must end.
 */
const INSERT_MS = 15_000;

/**
 * Usage events and daily totals in Postgres. A rollup on `today` totals the newest day the totals
 * already hold again, and every day after it up to today: the days before it were totaled by an
 * earlier run and can't have changed, the days after it are new, and a skipped night is caught up
 * by the next run. With no totals yet, it totals every finished day. Counting the newest day again
 * takes in a late event, one whose call started before midnight UTC and was written after a run
 * totaled its day. Calls take minutes at most, and a day stays the newest until the run after the
 * next midnight, so no late event is missed.
 */
export function sqlUsage(sql: Sql): UsageStore {
  return {
    insert: async (events) => {
      const columns = [
        events.map(({ at }) => at),
        events.map(({ command }) => command),
        events.map(({ person }) => person),
        events.map(({ surface }) => surface),
        events.map(({ app }) => app),
        events.map(({ ms }) => Math.round(ms)),
        events.map(({ ok }) => ok),
        events.map(({ activity }) => (activity === undefined ? null : JSON.stringify(activity))),
      ];
      await sql.query(INSERT, columns, { timeoutMs: INSERT_MS });
    },
    opened: async (person, since, command = OPEN_COMMAND, principalId) =>
      rowsOf(
        Opening,
        (await sql.query(OPENED, [person, since, command, principalId ?? null])).rows,
      ).map(({ subject, ...opened }) => (subject ? { ...opened, subject } : opened)),
    totals: async (from, before) => readTotals(sql, from, before),
    recentRefreshes: async (person, since, principalId) =>
      rowsOf(
        RefreshRow,
        (await sql.query(REFRESHES, [person, since, principalId ?? null])).rows,
      ).map(({ activity, ...row }) => ({
        ...row,
        command: "analysis.run",
        ms: 0,
        ok: true,
        ...(activity === null ? {} : { activity }),
      })),
    recentActivity: async (person, since, principalId) =>
      rowsOf(
        ActivityRow,
        (await sql.query(RECENT_ACTIVITY, [person, since, principalId ?? null])).rows,
      ).map(({ activity, ...row }) => ({
        ...row,
        ms: 0,
        ok: true,
        ...(activity === null ? {} : { activity }),
      })),
    rollUp: async (today) => {
      const [newest] = rowsOf(Newest, (await sql.query(NEWEST)).rows);
      const from = newest?.day ?? null;
      await sql.query(TOTAL, [from === null ? "-infinity" : startOf(from), startOf(today)]);
      await sql.query(FORGET, [startOf(firstNamedDay(today))]);
    },
  };
}

const ADD_RUN = `INSERT INTO usage_ledger (at, month, person, surface, conversation, model,
    input_tokens, output_tokens, cache_read_tokens, cache_write_tokens, cost_usd, host_key)
  VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`;

const SPEND = `SELECT person, sum(cost_usd)::float8 AS "costUsd", count(*)::int AS runs
  FROM usage_ledger
  WHERE month = $1
  GROUP BY person
  ORDER BY sum(cost_usd) DESC, person COLLATE "C"`;

const CONVERSATION = `SELECT model, sum(cost_usd)::float8 AS "costUsd",
    sum(input_tokens)::float8 AS "inputTokens", sum(output_tokens)::float8 AS "outputTokens",
    sum(cache_read_tokens)::float8 AS "cacheReadTokens",
    sum(cache_write_tokens)::float8 AS "cacheWriteTokens"
  FROM usage_ledger
  WHERE conversation = $1
  GROUP BY model`;

const ModelTotals = Type.Object({ model: Type.String(), ...LedgerTotals.properties });

/**
 * Held until the transaction ends, by one record of the month at a time. Each statement after it
 * reads what the record before committed, as Postgres takes a fresh snapshot per statement.
 */
const LOCK_MONTH = `SELECT pg_advisory_xact_lock(hashtext('usage_ledger ' || $1))`;

const MONTH_COST = `SELECT coalesce(sum(cost_usd), 0)::float8 AS "all",
    coalesce(sum(cost_usd) FILTER (WHERE host_key), 0)::float8 AS host,
    coalesce(sum(cost_usd) FILTER (WHERE person = $2), 0)::float8 AS person
  FROM usage_ledger WHERE month = $1`;

const MonthCost = Type.Object({ all: Type.Number(), host: Type.Number(), person: Type.Number() });

const HOST_SPEND = `SELECT coalesce(sum(cost_usd), 0)::float8 AS host
  FROM usage_ledger WHERE month = $1 AND host_key`;

const HostSpend = Type.Object({ host: Type.Number() });

async function addRun(sql: Queries, run: LedgerRun) {
  return sql.query(ADD_RUN, [
    run.at,
    run.month,
    run.person,
    run.surface,
    run.conversation,
    run.model,
    run.inputTokens,
    run.outputTokens,
    run.cacheReadTokens,
    run.cacheWriteTokens,
    run.costUsd,
    run.hostKey,
  ]);
}

/** The usage ledger in Postgres. */
export function sqlLedger(sql: Sql): UsageLedger {
  return {
    lasts: true,
    add: async (run) => {
      await addRun(sql, run);
    },
    book: async (runs) => {
      const { month, person } = bookedFor(runs);
      return sql.transaction(async (tx) => {
        await tx.query(LOCK_MONTH, [month]);
        const [spent] = rowsOf(MonthCost, (await tx.query(MONTH_COST, [month, person])).rows);
        for (const run of runs) {
          await addRun(tx, run);
        }
        return bookedAround(spent ?? { all: 0, host: 0, person: 0 }, runs);
      });
    },
    spend: async (month) => rowsOf(PersonSpend, (await sql.query(SPEND, [month])).rows),
    hostSpend: async (month) =>
      rowsOf(HostSpend, (await sql.query(HOST_SPEND, [month])).rows)[0]?.host ?? 0,
    retirePerson: async (person, former) => {
      await sql.query("UPDATE usage_ledger SET person = $2 WHERE person = $1", [person, former]);
    },
    conversation: async (conversation) => {
      const rows = rowsOf(ModelTotals, (await sql.query(CONVERSATION, [conversation])).rows);
      return Object.fromEntries(rows.map(({ model, ...totals }) => [model, totals]));
    },
  };
}
