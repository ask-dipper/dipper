// Did moving the money help? Sales go up and down for many reasons, so this never just compares before and after.
import type { Day } from "../../connectors/ads/ads.ts";

export interface Judged { readonly verdict: "helped" | "hurt" | "unclear" | "nothing to compare"; readonly gain: number; readonly give: number }

const mean = (values: readonly number[]): number => values.reduce((all, each) => all + each, 0) / values.length;
const spread = (values: readonly number[]): number => values.reduce((all, each) => all + (each - mean(values)) ** 2, 0) / (values.length - 1);

/**
 * Compares the two campaigns with the ones nobody touched, day by day, so a holiday that lifts
 * everything is not taken for a good move. It says "unclear" unless the gap is well past ordinary luck.
 */
export function judge(before: readonly Day[], after: readonly Day[], moved: ReadonlySet<string>, touched: ReadonlySet<string>): Judged {
  const ratios = (days: readonly Day[]): { ratio: number[]; rest: number } => {
    const byDay = Map.groupBy(days, ({ day }) => day);
    const each = [...byDay.values()].map((rows) => {
      const sum = (wanted: (campaign: string) => boolean): number =>
        rows.filter(({ campaign }) => wanted(campaign)).reduce((all, { sales }) => all + sales, 0);
      return { ours: sum((id) => moved.has(id)), rest: sum((id) => !touched.has(id) && !moved.has(id)) };
    });
    return { ratio: each.filter(({ rest }) => rest > 0).map(({ ours, rest }) => ours / rest), rest: each.length === 0 ? 0 : mean(each.map(({ rest }) => rest)) };
  };
  const [was, is] = [ratios(before), ratios(after)];
  if (was.ratio.length < 5 || is.ratio.length < 5) return { verdict: "nothing to compare", gain: 0, give: 0 };
  const gain = (mean(is.ratio) - mean(was.ratio)) * is.rest;
  // About 95 in 100 weeks where nothing really changed land inside this.
  const give = 2.2 * Math.sqrt(spread(was.ratio) / was.ratio.length + spread(is.ratio) / is.ratio.length) * is.rest;
  return { verdict: gain > give ? "helped" : gain < -give ? "hurt" : "unclear", gain: Math.round(gain), give: Math.round(give) };
}
