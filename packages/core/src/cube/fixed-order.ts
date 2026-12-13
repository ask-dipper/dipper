import type { CubeQuery } from "./schema.ts";

/**
 * The query's own order, then every dimension and time bucket ascending, so each row has one
 * place and no row repeats or goes missing between pages.
 */
export function withFixedOrder(query: CubeQuery): CubeQuery {
  const order = query.order ?? [];
  const named = new Set(order.map(([member]) => member));
  const grouped = [
    ...(query.dimensions ?? []),
    ...(query.timeDimensions ?? []).flatMap((time) =>
      time.granularity === undefined ? [] : [time.dimension],
    ),
  ].filter((member) => !named.has(member));
  const fixed = [...order, ...grouped.map((member): [string, "asc"] => [member, "asc"])];
  return fixed.length === 0 ? query : { ...query, order: fixed };
}
