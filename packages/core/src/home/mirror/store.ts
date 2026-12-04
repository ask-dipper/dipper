// The Home mirror (concept/interface.md#home-mirror): each number tile as Cube last answered it,
// kept by the web server so opening Home doesn't reach the warehouse. A tile is kept under its
// metric, the days it covers, and the client's day it was read on, since the days move with the
// day. It holds totals only, the same for everyone who can query the metric, and whoever reads
// one is checked against the model first (home.metric.run).
import Type, { type Static } from "typebox";
import { HomeMetricResult, type HomeRange } from "../../metrics/result.ts";

/** A tile as home.metric.run answers with it, and the date it was counted by. */
export const MirroredTile = Type.Object({
  result: HomeMetricResult,
  asOf: Type.Union([Type.String(), Type.Null()]),
  date: Type.String({ description: "The time dimension the metric was counted by." }),
});
export type MirroredTile = Static<typeof MirroredTile>;

/** Which tile: the metric, the days it covers, and the client's day they are counted back from. */
export interface TileKey {
  readonly metric: string;
  /** The person's weeks or months, or undefined for the last 7 completed days. */
  readonly range: HomeRange | undefined;
  /** Today in the client's time zone, such as 2026-11-18. */
  readonly today: string;
}

/** Where the tiles live. Times are ISO 8601 instants. */
export interface HomeMirror {
  /** The tile, or undefined when it isn't mirrored for that day. */
  readonly get: (key: TileKey) => Promise<MirroredTile | undefined>;
  /** Keeps the tile, in place of any kept under the same key. */
  readonly put: (key: TileKey, tile: MirroredTile, at: string) => Promise<void>;
  /** Drops the tiles read on days before this one, which no Home shows again. */
  readonly prune: (today: string) => Promise<void>;
  /** When the last refresh started, or undefined when there has been none. */
  readonly refreshedAt: () => Promise<string | undefined>;
  readonly markRefreshed: (at: string) => Promise<void>;
  readonly close: () => void;
}

/** The days a tile covers as one word: `7d`, or such as `4w` and `3m+` with the current one. */
export function daysKey(range: HomeRange | undefined): string {
  if (range === undefined) {
    return "7d";
  }
  return `${String(range.count)}${range.unit === "week" ? "w" : "m"}${range.current ? "+" : ""}`;
}

/** A mirror that lasts as long as the process, for tests. */
export function memoryMirror(): HomeMirror {
  const tiles = new Map<string, { readonly today: string; readonly tile: MirroredTile }>();
  let refreshed: string | undefined;
  const nameOf = ({ metric, range, today }: TileKey) => `${metric} ${daysKey(range)} ${today}`;
  return {
    get: async (key) => Promise.resolve(tiles.get(nameOf(key))?.tile),
    put: async (key, tile) => {
      tiles.set(nameOf(key), { today: key.today, tile });
      return Promise.resolve();
    },
    prune: async (today) => {
      for (const [name, kept] of tiles) {
        if (kept.today < today) {
          tiles.delete(name);
        }
      }
      return Promise.resolve();
    },
    refreshedAt: async () => Promise.resolve(refreshed),
    markRefreshed: async (at) => {
      refreshed = at;
      return Promise.resolve();
    },
    close: () => undefined,
  };
}
