// A metric's or segment's draft is kept by its name in the cube, shared by everyone who may add
// to the model (concept/metrics.md#adding-a-metric). Someone who only drafts metrics has their own.
import { savesOwn } from "../drafts/authored.ts";
import { draftStorage, fits } from "../drafts/stores.ts";
import type { Drafts } from "../drafts/versioned.ts";
import { MetricDraftBody, nameOf, type MetricDraft } from "./draft.ts";
import { SegmentDraftBody, type SegmentDraft } from "./segment-draft.ts";

declare module "../drafts/stores.ts" {
  interface DraftBodies {
    metric: MetricDraftBody;
    segment: SegmentDraftBody;
  }
}

/** A definition that joins a cube, as a metric's or a segment's does. */
interface InCube {
  readonly name?: string;
  readonly cube: string;
  readonly title: string;
}

/** The name a metric's or a segment's draft is kept by, such as orders.big_orders. */
const inCube = (definition: InCube): string => `${definition.cube}.${nameOf(definition)}`;

const metricStorage = draftStorage("metric", "metric-drafts", fits(MetricDraftBody));

export const METRIC_DRAFTS: Drafts<MetricDraft> = {
  ...metricStorage,
  nameOf: inCube,
  beforeSave: savesOwn(metricStorage),
};

export const SEGMENT_DRAFTS: Drafts<SegmentDraft> = {
  ...draftStorage("segment", "segment-drafts", fits(SegmentDraftBody)),
  nameOf: inCube,
};
