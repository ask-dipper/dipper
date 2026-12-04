// The values SQL reads as $name, as types alone. No DuckDB here, so browser code can import it
// (apps/derived.ts, through @dipper/core/browser).

/**
 * A value with its type. A date is 2026-11-02; a timestamp is 2026-11-02T09:30:00.000, as Cube
 * writes times, with or without the time. Null is no value, such as an open end of a range, and
 * keeps its type (typed-nulls.ts). A number is a DOUBLE even when it is whole, so SQL that needs
 * an integer, such as range($n), casts it: CAST($n AS BIGINT).
 */
export type SqlParameter =
  | { readonly type: "string"; readonly value: string | null }
  | { readonly type: "number"; readonly value: number | null }
  | { readonly type: "boolean"; readonly value: boolean | null }
  | { readonly type: "date"; readonly value: string | null }
  | { readonly type: "timestamp"; readonly value: string | null };

export type SqlParameters = Readonly<Record<string, SqlParameter>>;
