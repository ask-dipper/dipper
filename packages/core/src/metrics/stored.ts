// A metric's or segment's draft is kept by its name in the cube, shared by everyone who may add
// to the model (concept/metrics.md#adding-a-metric).
import { draftStorage } from "../drafts/stores.ts";
import { Value } from "typebox/value";
import type { Drafts } from "../drafts/versioned.ts";
import { MetricDraftBody, nameOf, type MetricDraft } from "./draft.ts";
import { SegmentDraftBody, type SegmentDraft } from "./segment-draft.ts";

declare module "../drafts/stores.ts" {
  interface DraftBodies {
    metric: MetricDraftBody;
    segment: SegmentDraftBody;
  }
}

function isMetricDraft(value: unknown): value is MetricDraftBody {
  return Value.Check(MetricDraftBody, value);
}

function isSegmentDraft(value: unknown): value is SegmentDraftBody {
  return Value.Check(SegmentDraftBody, value);
}

/** A definition that joins a cube, as a metric's or a segment's does. */
interface InCube {
  readonly name?: string;
  readonly cube: string;
  readonly title: string;
}

/** The name a metric's or a segment's draft is kept by, such as orders.big_orders. */
const inCube = (definition: InCube): string => `${definition.cube}.${nameOf(definition)}`;

export const METRIC_DRAFTS: Drafts<MetricDraft> = {
  ...draftStorage("metric", "metric-drafts", isMetricDraft),
  nameOf: inCube,
};

export const SEGMENT_DRAFTS: Drafts<SegmentDraft> = {
  ...draftStorage("segment", "segment-drafts", isSegmentDraft),
  nameOf: inCube,
};
