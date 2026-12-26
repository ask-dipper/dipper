// The Home mirror (concept/interface.md#home-mirror): each number tile as Cube last answered it,
// kept by the web server so opening Home doesn't reach the warehouse. A tile is kept under its
// metric, the days it covers, and the client's day it was read on, since the days move with the
// day. It holds totals only, the same for everyone who can query the metric, and whoever reads
// one is checked against the model first (home.metric.run).
import Type, { type Static } from "typebox";
import { canonical } from "../../json.ts";
import { HomeMetricResult, type HomeRange } from "../../model/metric-result.ts";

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
  readonly range: HomeRange;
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

/** The dates a tile covers as text, the same whatever order its fields were saved in. */
export const daysKey = (range: HomeRange): string => canonical(range);
