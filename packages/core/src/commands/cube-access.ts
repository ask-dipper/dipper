// cube.access.draft, and its kind of the draft.* commands, which preview and publish it
// (concept/metrics.md#changing-who-sees-a-cube): admins, developers, and Dipper's support account
// change which groups see a whole cube. It goes the way a new metric does: a shared draft, a
// check Cube runs from a draft the live model never holds, and a publish that commits as the
// person. The in-app agent has them too: it drafts unasked, and Dipper asks before a publish.
import { audienceDraftSummary } from "../cubes/summary.ts";
import Type from "typebox";
import { defineCommand, type Command, type Context } from "../command.ts";
import { AudienceDraft, AudienceDraftBody } from "../cubes/audience-draft.ts";
import { AudienceChange } from "../cubes/audience-preview.ts";
import { planAudience, type AudiencePlan } from "../cubes/audience.ts";
import { AUDIENCE_DRAFTS } from "../cubes/stored.ts";
import { ReadVersion, Version } from "../drafts/schemas.ts";
import { readDraft, saveDraft } from "../drafts/versioned.ts";
import { publishChecked } from "../model/publish.ts";
import { keptKind, type DraftStep, type KeptKind } from "./model-drafts.ts";
import { FOR_AUTHORS } from "./roles.ts";

// Who sees a cube is an admin's to change as well as a developer's: it is access, not building.
const FLAGS = { ...FOR_AUTHORS, orAdmin: true } as const;
const ONLY = "Admins, developers, and Dipper's support account only.";
const Groups = Type.Array(Type.String());

const Named = Type.Object({ cube: AudienceDraft.properties.cube }, { additionalProperties: false });
const Kept = Type.Object({ ...AudienceDraftBody.properties, version: Version });

function plannedOf({
  text: _text,
  check: _check,
  ...told
}: AudiencePlan): Omit<AudiencePlan, "text" | "check"> {
  return told;
}

/** Publishes the cube's draft at the version the caller read, and removes the draft. */
async function publish(
  context: Context,
  { cube, version }: { readonly cube: string; readonly version?: number | undefined },
): Promise<Omit<AudiencePlan, "text" | "check">> {
  // Cube runs the cube with its new policy, when it has a metric to run.
  return publishChecked(
    context,
    AUDIENCE_DRAFTS,
    { name: cube, version },
    {
      plan: planAudience,
      check: ({ check: query, name }) => query && { what: name, query },
      commit: (planned) => ({
        message: `Change who sees cube "${cube}"`,
        result: plannedOf(planned),
      }),
    },
  );
}

export const cubeAccessDraft: Command = defineCommand({
  name: "cube.access.draft",
  description: `Checks a change to which groups see a whole cube, and saves it as that cube's draft, replacing the draft it had. Returns who would see each metric and dimension before and after, who gains and who loses the cube, what uses it when someone loses it, and the draft's new version. ${ONLY} They share the drafts. groups is every group that will see the cube, in full. A group that stays keeps exactly what it sees now. A group left out stops seeing the cube. A new group sees the metrics and dimensions every group sees now, never one only some groups see, and never one that reads a column another cube on the same mart hides from it: warnings names each. everyone is every person, so it is named alone or beside groups the cube already has. It works on any cube, added from Dipper or written by hand, and changes only the access policy's lines. A cube that extends another is changed in the client repo. Nothing is published: draft.publish has Cube run the cube, then writes it. To change who sees one metric or dimension, draft that one with its groups.`,
  input: Type.Object(
    { ...AudienceDraft.properties, version: ReadVersion },
    { additionalProperties: false },
  ),
  output: Type.Object({ ...AudienceChange.properties, version: Version }),
  effects: "write",
  draft: true,
  ...FLAGS,
  run: async ({ version: expected, ...definition }, context) => {
    const plan = await planAudience(context, definition);
    const version = await saveDraft(AUDIENCE_DRAFTS, context, { definition, expected });
    return { result: { ...plannedOf(plan), version } };
  },
});

/** What draft.preview runs: the change worked out again against the model as it is now. */
const cubeAccessPreview: DraftStep = {
  output: Type.Object({ ...AudienceChange.properties, version: Version }),
  run: async ({ name }, context) => {
    const kept = await readDraft(AUDIENCE_DRAFTS, context, name);
    const plan = await planAudience(context, kept.definition);
    return { ...plannedOf(plan), version: kept.version };
  },
};

/**
 * Who sees a cube, as the draft.* commands take it. Admins may preview and publish it too. What
 * uses the cube stays as it is, and shows nothing from it to people who no longer see it.
 */
export const cubeAccessKept: KeptKind = {
  ...keptKind({
    approval: {
      guidance:
        "Tell the person who gains and who loses the cube, from the draft's warnings, then run draft.publish with the version cube.access.draft returned.",
      summary: audienceDraftSummary,
    },
    drafts: AUDIENCE_DRAFTS,
    key: "cube",
    singular: "who sees the cube",
    plural: "cube access changes",
    Named,
    Kept,
    orAdmin: true,
    listed: { fields: { groups: Groups }, of: ({ groups }) => ({ groups }) },
  }),
  preview: cubeAccessPreview,
  publish: {
    output: AudienceChange,
    run: async ({ name, version }, context) => publish(context, { cube: name, version }),
  },
};
