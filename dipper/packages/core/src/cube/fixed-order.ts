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
 * The order for a query that names none and reads the members in `hidden`: the groupings the
 * caller can see, or an empty order when there are none. With no order at all, Cube sorts by the
 * first time bucket, else the first measure, else the first dimension, and the rows' places would
 * rank the values Dipper masks. An empty order tells Cube not to sort.
 */
export function withoutHiddenOrder(query: CubeQuery, hidden: ReadonlySet<string>): CubeQuery {
  return (query.order ?? []).length > 0 ? query : withFixedOrder({ ...query, order: [] }, hidden);
}
