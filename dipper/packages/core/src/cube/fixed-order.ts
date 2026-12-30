import type { CubeQuery } from "./schema.ts";

/**
 * The query's own order, then every dimension and time bucket ascending, so each row has one
 * place and no row repeats or goes missing between pages. It leaves out the members in `except`.
 */
export function withFixedOrder(
  query: CubeQuery,
  except: ReadonlySet<string> = new Set(),
): CubeQuery {
  const order = query.order ?? [];
  const named = new Set(order.map(([member]) => member));
  const grouped = [
    ...(query.dimensions ?? []),
    ...(query.timeDimensions ?? []).flatMap((time) =>
      time.granularity === undefined ? [] : [time.dimension],
    ),
  ].filter((member) => !named.has(member) && !except.has(member));
  const fixed = [...order, ...grouped.map((member): [string, "asc"] => [member, "asc"])];
  return fixed.length === 0 ? query : { ...query, order: fixed };
}

/**
 * Keeps Cube from sorting by a member in `hidden` when a query names no order, since the rows'
 * places would rank the values Dipper masks. Cube then sorts by the first time bucket, else the
 * first measure, else the first dimension. If that member is hidden, the query sorts by the
 * groupings the caller can see instead, or by nothing when there are none: an empty order tells
 * Cube not to sort. Otherwise Cube's default stays, so a limit keeps the top rows.
 */
export function withoutHiddenOrder(query: CubeQuery, hidden: ReadonlySet<string>): CubeQuery {
  if (query.order !== undefined) {
    return query;
  }
  const bucket = query.timeDimensions?.find((time) => time.granularity !== undefined);
  const sorted = bucket?.dimension ?? query.measures?.[0] ?? query.dimensions?.[0];
  return sorted !== undefined && hidden.has(sorted)
    ? withFixedOrder({ ...query, order: [] }, hidden)
    : query;
}
