// A new cube's stored draft (concept/metrics.md#adding-a-cube): one per cube, kept by the name the
// cube would have, and shared by everyone who may add cubes (drafts/versioned.ts).
import type { Context } from "../command.ts";
import { draftStorage } from "../drafts/stores.ts";
import { Value } from "typebox/value";
import type { Drafts } from "../drafts/versioned.ts";
import { CommandError } from "../errors.ts";
import { nameOf } from "../metrics/draft.ts";
import { AudienceDraftBody, type AudienceDraft } from "./audience-draft.ts";
import { CubeDraftBody, type CubeDraft } from "./draft.ts";
import { isViewDraft, type ViewDraft, type ViewDraftBody } from "./view-draft.ts";
import { CubeYamlDraftBody, type CubeYamlDraft } from "./yaml-draft.ts";

declare module "../drafts/stores.ts" {
  interface DraftBodies {
    cube: CubeDraftBody;
    "cube.access": AudienceDraftBody;
    "cube.view": ViewDraftBody;
    "cube.yaml": CubeYamlDraftBody;
  }
}

async function refuseCompetingCubeDraft(
  context: Context,
  other: "cube" | "cube.yaml",
  name: string,
): Promise<void> {
  const stored = await context.draftStores?.[other]?.get(name);
  if (stored?.draft !== undefined) {
    throw new CommandError(
      "conflict",
      `${name} already has an open ${other} draft. Publish or discard it with draft.discard first.`,
    );
  }
}

function isCubeDraft(value: unknown): value is CubeDraftBody {
  return Value.Check(CubeDraftBody, value);
}

export const CUBE_DRAFTS: Drafts<CubeDraft> = {
  ...draftStorage("cube", "new-cubes", isCubeDraft),
  nameOf,
  beforeSave: async (context, name) => refuseCompetingCubeDraft(context, "cube.yaml", name),
};

function isAudienceDraft(value: unknown): value is AudienceDraftBody {
  return Value.Check(AudienceDraftBody, value);
}

/** The drafts of who sees a cube the model has, one per cube, kept by the cube's name. */
export const AUDIENCE_DRAFTS: Drafts<AudienceDraft> = {
  ...draftStorage("cube.access", "cube-audiences", isAudienceDraft),
  nameOf: ({ cube }) => cube,
};

/** The drafts of Cube views, one per view, kept by the view's name. */
export const VIEW_DRAFTS: Drafts<ViewDraft> = {
  ...draftStorage("cube.view", "cube-views", isViewDraft),
  nameOf: ({ name }) => name,
};

function isCubeYamlDraft(value: unknown): value is CubeYamlDraftBody {
  return Value.Check(CubeYamlDraftBody, value);
}

/** The drafts of Cube YAML files, one per cube, kept by the cube's name. */
export const CUBE_YAML_DRAFTS: Drafts<CubeYamlDraft> = {
  ...draftStorage("cube.yaml", "cube-yaml", isCubeYamlDraft),
  nameOf: ({ cube }) => cube,
  beforeSave: async (context, name) => refuseCompetingCubeDraft(context, "cube", name),
};
