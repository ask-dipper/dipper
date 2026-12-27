// The periods and queries shared by metric, segment and cube previews (concept/metrics.md).
import { policyNamesOf } from "../access/access.ts";
import type { Noun } from "../drafts/versioned.ts";
import type { Context } from "../command.ts";
import { loadQuery, type CubeConnection } from "../cube/client.ts";
import type { CubeQuery, QueryResult } from "../cube/schema.ts";
import { addDays, addUnits, startOf, todayIn } from "../dates/calendar.ts";
import type { Span } from "../model/metric-preview-result.ts";
import { requestFor } from "./request.ts";

/**
 * Why the person gets no numbers, when their groups wouldn't see what the draft adds: a preview
 * runs with the person's own groups, so drafting is never a way to read data.
 */
export function hiddenFrom(
  context: Pick<Context, "person">,
  visibleTo: readonly string[],
  noun: Noun,
): string | undefined {
  if (policyNamesOf(context.person).some((name) => visibleTo.includes(name))) {
    return undefined;
  }
  const those = visibleTo.length === 1 ? "that group" : "one of those groups";
  return `You can't see this ${noun}'s numbers. It would be for ${visibleTo.join(", ")}, and you aren't in ${those}.`;
}

interface Counted {
  readonly metrics: string[];
  readonly date: string | undefined;
  readonly segment?: string | undefined;
}

export interface Numbers {
  readonly total: QueryResult;
  readonly byMonth: QueryResult | null;
  readonly days?: Span;
  readonly months?: Span;
}

/** Pick the periods once. Every side of a preview uses them, even across midnight. */
export function previewQueries(context: Context): PreviewQueries {
  const today = todayIn(context.timezone, context.now());
  const thisMonth = startOf(today, "month", context.weekStart);
  const days = { from: addDays(today, -30), to: addDays(today, -1) };
  const months = { from: addUnits(thisMonth, -12, "month"), to: addDays(thisMonth, -1) };

  async function ask(
    cube: CubeConnection,
    { metrics, date, segment }: Counted,
    by: "total" | "month",
  ) {
    const { from, to } = by === "month" ? months : days;
    const query: CubeQuery = { measures: metrics };
    if (segment !== undefined) {
      query.segments = [segment];
    }
    if (date !== undefined) {
      query.timeDimensions = [
        { dimension: date, dateRange: [from, to], ...(by === "month" ? { granularity: by } : {}) },
      ];
    }
    return loadQuery(cube, requestFor(context, query));
  }

  const total = async (cube: CubeConnection, counted: Counted) => ask(cube, counted, "total");

  /** A cube with no date gets just one number over all time. */
  async function numbers(cube: CubeConnection, counted: Counted): Promise<Numbers> {
    if (counted.date === undefined) {
      return { total: await total(cube, counted), byMonth: null };
    }
    const [sum, byMonth] = await Promise.all([total(cube, counted), ask(cube, counted, "month")]);
    return { days, months, total: sum, byMonth };
  }

  return { days, total, numbers };
}

export interface PreviewQueries {
  readonly days: Span;
  readonly total: (cube: CubeConnection, counted: Counted) => Promise<QueryResult>;
  readonly numbers: (cube: CubeConnection, counted: Counted) => Promise<Numbers>;
}
