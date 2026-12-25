// A made-up store: a steady trade in each region, that drifts and has luck in it, plus what ads bring.
import { luck } from "../luck.ts";
import type { Sales } from "./sales.ts";

const DAY = 86_400_000;
export interface Store {
  /** Sales a day that would come without any ads. */
  readonly base: number;
  readonly regions: readonly { readonly name: string; readonly size: number }[];
  /** Sales ads brought in one region on one day. */
  readonly brought: (day: number, region: string) => number;
  /** Moves every region at once, such as a sale or a holiday. What ads bring stays what it is. */
  readonly market?: ((day: number) => number) | undefined;
  /** How much a region's day can be off by luck. */
  readonly noise?: number | undefined;
}

export function fakeSales(start: Date, { base, regions, brought, market = () => 1, noise = 0.15 }: Store): Sales {
  const total = regions.reduce((all, { size }) => all + size, 0);
  /** Regions slowly go their own way for months at a time. */
  const drift = (region: string, day: number): number => {
    const [month, into] = [Math.floor(day / 45), (((day % 45) + 45) % 45) / 45];
    return 1 + 0.08 * ((1 - into) * luck(`${region} m${String(month)}`) + into * luck(`${region} m${String(month + 1)}`));
  };
  return {
    async sold(from, to) {
      const first = Math.floor((from.getTime() - start.getTime()) / DAY);
      return Array.from({ length: Math.floor((to.getTime() - from.getTime()) / DAY) }, (_, index) => first + index).flatMap((day) =>
        regions.map(({ name, size }) => ({
          day: new Date(start.getTime() + day * DAY).toISOString().slice(0, 10), region: name,
          sales: ((market(day) * base * size) / total) * drift(name, day) * (1 + noise * luck(`${name} d${String(day)}`)) + brought(day, name),
        })));
    },
  };
}
