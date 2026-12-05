// cube.yaml.draft, and the cube.yaml kind of the draft.* commands: validated Cube YAML
// authoring for developers and Dipper's support account, supporting new cubes and edits (reordering,
// custom granularities, rolling windows, and all Dipper metadata) while preserving every Dipper
// SQL, access, PII, key/join, view, drift, preview, and publish guardrail.
import Type from "typebox";
import { defineCommand, type Command, type Context } from "../command.ts";
import { ADDED_CALENDAR } from "../cubes/calendar-file.ts";
import { ADDED_COVERAGE, withCoverageCube } from "../cubes/coverage-file.ts";
import { joinRepeats } from "../cubes/draft-joins.ts";
import { countKey } from "../cubes/key-count.ts";
import { lookupRepeats } from "../cubes/preview.ts";
import { CUBE_YAML_DRAFTS } from "../cubes/stored.ts";
import { cubeYamlDraftSummary } from "../cubes/summary.ts";
import {
  applyYamlEdits,
  CubeYamlDraftInput,
  KeptCubeYamlDraft,
  normalizeNewlines,
  type CubeYamlDraft,
  type CubeYamlEdit,
} from "../cubes/yaml-draft.ts";
import { planCubeYaml, sha256Hex, type CubeYamlPlan } from "../cubes/yaml-plan.ts";
import { CubeYamlPlanned, CubeYamlPreviewResult } from "../cubes/yaml-preview-result.ts";
import { plannedResultOf, previewCubeYaml, verifyCubeYamlInCube } from "../cubes/yaml-preview.ts";
import { PREVIEWED } from "../drafts/approval.ts";
import { Version } from "../drafts/inputs.ts";
import { readDraft, saveDraft } from "../drafts/versioned.ts";
import { CommandError, invalidInput } from "../errors.ts";
import { MODEL_NAME } from "../metrics/names.ts";
import { withoutTerms } from "../metrics/retire.ts";
import { readModel } from "../model/model.ts";
import { publishChecked } from "../model/publish.ts";
import { FOR_AUTHORS, modelKept, ONLY, type KeptKind } from "./model-drafts.ts";

const CubeName = Type.String({
  pattern: MODEL_NAME,
  description: "The cube's name in queries, such as orders.",
});

const Named = Type.Object({ cube: CubeName }, { additionalProperties: false });

interface CandidateDraft {
  readonly candidate: CubeYamlDraft;
  readonly expected: number | undefined;
  readonly hadOpenDraft: boolean;
}

type StoredYamlDraft = Awaited<
  ReturnType<NonNullable<ReturnType<typeof CUBE_YAML_DRAFTS.store>>["get"]>
>;

function draftFromOpenEdits(
  input: CubeYamlDraftInput,
  edits: readonly CubeYamlEdit[],
  open: { readonly draft: NonNullable<StoredYamlDraft["draft"]>; readonly version: number },
  context: { readonly existingFile: string | undefined; readonly liveHash: string | undefined },
): CandidateDraft {
  const { draft, version } = open;
  const baseHash = draft.definition.baseHash;
  if (baseHash !== context.liveHash) {
    throw new CommandError(
      "conflict",
      `${context.existingFile ?? input.cube} changed since this draft was started. Read the latest file with cube.get and re-draft with yaml.`,
    );
  }
  return {
    candidate: {
      cube: input.cube,
      title: input.cube,
      yaml: applyYamlEdits(draft.definition.yaml, edits),
      ...(baseHash === undefined ? {} : { baseHash }),
    },
    expected: input.version ?? version,
    hadOpenDraft: true,
  };
}

function draftFromEdits(
  input: CubeYamlDraftInput,
  stored: StoredYamlDraft | undefined,
  live: {
    readonly file: string | undefined;
    readonly text: string | undefined;
    readonly hash: string | undefined;
  },
): CandidateDraft {
  const edits = input.edits ?? [];
  if (stored?.draft !== undefined) {
    return draftFromOpenEdits(
      input,
      edits,
      { draft: stored.draft, version: stored.version },
      { existingFile: live.file, liveHash: live.hash },
    );
  }
  if (live.text === undefined || live.hash === undefined) {
    throw invalidInput(
      `${input.cube} does not exist yet and has no open cube.yaml draft. Provide full yaml to create a new cube.`,
    );
  }
  return {
    candidate: {
      cube: input.cube,
      title: input.cube,
      yaml: applyYamlEdits(live.text, edits),
      baseHash: live.hash,
    },
    expected: input.version ?? 0,
    hadOpenDraft: false,
  };
}

async function buildCandidateDraft(
  context: Context,
  input: CubeYamlDraftInput,
): Promise<CandidateDraft> {
  if ((input.yaml === undefined) === (input.edits === undefined)) {
    throw invalidInput("Give either yaml or edits, not both and not neither.");
  }
  const [model, stored] = await Promise.all([
    readModel(context.repoDir),
    CUBE_YAML_DRAFTS.store(context)?.get(input.cube),
  ]);
  const existing = model.find(({ cube }) => cube.name === input.cube);
  const text = existing === undefined ? undefined : normalizeNewlines(existing.text);
  const hash = text === undefined ? undefined : sha256Hex(text);
  if (input.yaml !== undefined) {
    return {
      candidate: {
        cube: input.cube,
        title: input.cube,
        yaml: normalizeNewlines(input.yaml),
        ...(hash === undefined ? {} : { baseHash: hash }),
      },
      expected: input.version,
      hadOpenDraft: stored?.draft !== undefined,
    };
  }
  return draftFromEdits(input, stored, { file: existing?.file, text, hash });
}

async function verifyBeforePublish(context: Context, planned: CubeYamlPlan): Promise<void> {
  if (planned.keyCheck !== undefined) {
    const { rows, keys } = await countKey(context, planned.keyCheck);
    if (rows !== keys) {
      throw invalidInput(
        `${planned.key?.column ?? "key"} isn't different on every row: its ${String(rows)} rows hold ${String(keys)} values. Nothing was published.`,
      );
    }
  }
  const [repeated] = [
    ...(await lookupRepeats(context, planned.lookupCounts)),
    ...(await joinRepeats(context, { joins: planned.joinPlans })),
  ];
  if (repeated !== undefined) {
    throw invalidInput(repeated);
  }
  await verifyCubeYamlInCube(context, planned);
}

export const cubeYamlDraft: Command = defineCommand({
  name: "cube.yaml.draft",
  description: `Checks a Cube YAML file change or new cube from full yaml or sequential exact-match edits and saves it as a versioned cube.yaml draft. ${ONLY} Read an existing cube with cube.get first, or pass full yaml for a new cube. Supports reordering measures/dimensions/segments, custom granularities, rolling_window, and all Dipper metadata while validating SQL safety, dbt marts, access policies, PII, joins, calendar joins, primary keys, and managed views. Preview with draft.preview (kind cube.yaml) and publish with draft.publish.`,
  input: CubeYamlDraftInput,
  output: Type.Object({ ...CubeYamlPlanned, version: Version }),
  effects: "write",
  draft: true,
  ...FOR_AUTHORS,
  run: async (input, context) => {
    const { candidate, expected, hadOpenDraft } = await buildCandidateDraft(context, input);
    const plan = await planCubeYaml(context, candidate, { strictDrift: false });
    if (plan.beforeText !== undefined && plan.text === normalizeNewlines(plan.beforeText)) {
      throw invalidInput(
        hadOpenDraft
          ? `Those edits leave ${input.cube} identical to the published file. Discard the open draft with draft.discard if you want to drop your changes.`
          : `No changes to save for ${input.cube}.`,
      );
    }
    const definition: CubeYamlDraft = {
      cube: plan.name,
      title: plan.title,
      yaml: plan.text,
      ...(candidate.baseHash === undefined ? {} : { baseHash: candidate.baseHash }),
    };
    const version = await saveDraft(CUBE_YAML_DRAFTS, context, { definition, expected });
    return { result: { ...plannedResultOf(plan), version } };
  },
});

export const cubeYamlKept: KeptKind = {
  ...modelKept({
    approval: { guidance: PREVIEWED, summary: cubeYamlDraftSummary },
    drafts: CUBE_YAML_DRAFTS,
    key: "cube",
    singular: "cube",
    plural: "cubes",
    batchable: "cube",
    Named,
    Kept: KeptCubeYamlDraft,
  }),
  preview: {
    output: CubeYamlPreviewResult,
    run: async ({ name }, context) => {
      const { definition, version } = await readDraft(CUBE_YAML_DRAFTS, context, name);
      return { ...(await previewCubeYaml(context, definition)), version };
    },
  },
  publish: {
    output: Type.Object(CubeYamlPlanned),
    run: async ({ name: cube, version }, context) =>
      publishChecked(
        context,
        CUBE_YAML_DRAFTS,
        { name: cube, version },
        {
          plan: async (ctx, def) => planCubeYaml(ctx, def, { strictDrift: true }),
          first: async (planned) => verifyBeforePublish(context, planned),
          check: () => undefined,
          commit: async (planned) => {
            const coverage = await withCoverageCube(context, {
              sources: planned.sources,
              table: planned.table,
            });
            const terms = await withoutTerms(context, planned.retires);
            const added = `${coverage.length === 0 ? "" : ADDED_COVERAGE}${planned.beside.length === 0 ? "" : ADDED_CALENDAR}`;
            const verb = planned.changes ? "Update" : "Add";
            return {
              also: [...coverage, ...planned.beside, ...terms],
              message: `${verb} cube "${planned.title}"${added}`,
              result: plannedResultOf(planned),
            };
          },
        },
      ),
  },
};
