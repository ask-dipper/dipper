// segment.draft, and its kind of the draft.* commands, which preview and publish it
// (concept/metrics.md#adding-a-segment). Developers and Dipper's support
// account add a segment, a filter saved in the Cube model under a name, to a cube the model
// already has. It goes the way a new metric does: a shared draft, a preview Cube runs from a
// draft the live model never holds, and a publish that commits like any other.
import { segmentDraftSummary } from "../metrics/summary.ts";
import { PREVIEWED, readDraft } from "../drafts/versioned.ts";
import type { Plan } from "../metrics/plan.ts";
import { SegmentDraft, SegmentDraftBody } from "../metrics/segment-draft.ts";
import { previewSegment } from "../metrics/segment-preview.ts";
import { SegmentPreviewResult } from "../metrics/segment-preview-result.ts";
import { SEGMENT_DRAFTS } from "../metrics/stored.ts";
import { draftShapes, type DraftStep } from "../drafts/kind.ts";
import { planOptionsWithDrafts, planSegmentWithDrafts } from "./model-batch.ts";
import { draftCommands, SegmentName } from "./model-drafts.ts";

const SHAPES = draftShapes(
  { segment: SegmentName },
  { draft: SegmentDraft.properties, body: SegmentDraftBody.properties },
);

/** What draft.preview runs for a segment: what it keeps of the cube's rows. */
const segmentPreview: DraftStep = {
  output: SegmentPreviewResult,
  run: async ({ name }, context) => {
    const { definition, version } = await readDraft(SEGMENT_DRAFTS, context, name);
    return {
      ...(await previewSegment(context, definition, planOptionsWithDrafts(context))),
      version,
    };
  },
};

/**
 * What Cube is asked for beside the segment, so it compiles the segment and runs it: the cube's
 * first metric, or failing that its first dimension.
 */
function beside({ home }: Plan): { measures?: string[]; dimensions?: string[] } {
  const metric = (home.measures ?? [])[0]?.name;
  const dimension = (home.dimensions ?? [])[0]?.name;
  if (metric !== undefined) {
    return { measures: [`${home.name}.${metric}`] };
  }
  return dimension === undefined ? {} : { dimensions: [`${home.name}.${dimension}`] };
}

export const { draft: segmentDraft, kept: segmentKept } = draftCommands({
  approval: { guidance: PREVIEWED, summary: segmentDraftSummary },
  batchable: "cube",
  drafting:
    "Checks a new segment, a filter saved under a name, for a cube the model already has, and saves it as that segment's draft, replacing the draft it had. Returns it as publishing would write it, with the groups that would see it and the draft's new version. Developers and Dipper's support account only, who all share the drafts. It refuses a condition that reads anything but the cube's own columns, and saves nothing it refuses. Under the name of a segment the model already has, made in Dipper or written by hand, the draft changes that segment when published, and uses lists the apps, alerts, and the rest that would show the change: tell the person what they are; a segment's name never changes, so name it to change its title. It doesn't run the segment: draft.preview does, and draft.publish adds it to the model.",
  written: "The segment as the cube file will hold it, in YAML.",
  // Cube filters one row of the segment's cube by it.
  publishing: {
    drafts: SEGMENT_DRAFTS,
    plan: planSegmentWithDrafts,
    check: (plan) => ({ ...beside(plan), segments: [plan.name], limit: 1 }),
  },
  ...SHAPES,
  preview: segmentPreview,
  drafted: ({ version, ...definition }) => ({ definition, expected: version }),
});
