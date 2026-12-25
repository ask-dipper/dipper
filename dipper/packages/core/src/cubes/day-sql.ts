// The SQL of a time dimension (docs/cube-conventions.md#connection). Cube reads every time as an
// instant in UTC and groups it into days in the query's time zone, which Dipper sets to the
// client's. A column dbt types as a date holds a day with no time, which Cube would read as
// midnight UTC: west of UTC that falls on the day before. So a date column is read as the instant
// its day began in the client's time zone, and lands on its own day in every grouping and filter.
import type { Warehouse } from "../warehouse-settings.ts";
import type { MartColumn } from "../marts/dbt.ts";

/** Where a day begins: the client's time zone, and the warehouse whose SQL says so. */
export interface DayZone {
  readonly timezone: string;
  /** Unset, DuckDB. */
  readonly warehouse?: Warehouse | undefined;
}

/** True when dbt types the column as a calendar day with no time of day. */
export function isDateOnly(column: Pick<MartColumn, "type">): boolean {
  return /^\s*date\s*$/i.test(column.type ?? "");
}

/**
 * The instant the day in `column` began in the zone. Snowflake's is a UTC time with no zone, which
 * Cube's Snowflake session, in UTC, reads as that instant.
 */
export function dayStartSql(column: string, { timezone, warehouse }: DayZone): string {
  return warehouse === "snowflake"
    ? `CONVERT_TIMEZONE('${timezone}', 'UTC', ${column}::TIMESTAMP_NTZ)`
    : `timezone('${timezone}', ${column}::TIMESTAMP)`;
}

/** What a time dimension on the column reads: the column, or for a date the instant its day began. */
export function timeSqlOf(column: Pick<MartColumn, "name" | "type">, zone: DayZone): string {
  return isDateOnly(column) ? dayStartSql(column.name, zone) : column.name;
}
