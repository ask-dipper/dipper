// function.draft and function.remove, and how draft.* keeps and publishes a function
// (concept/functions.md#who-writes-them). An editor drafts their own. A developer or an admin
// publishes one, which commits functions/<name>.py as them.
import Type from "typebox";
import { changeRepoFile, removeRepoFile } from "../model/change-repo.ts";
import { defineCommand, type Context } from "../command.ts";
import {
  draftShapes,
  keptKind,
  namedVersion,
  type DraftStep,
  type KeptKind,
} from "../drafts/kind.ts";
import {
  clearPublished,
  listDrafts,
  missingDraft,
  mustBeVersion,
  readDraft,
  saveDraft,
  summaryOf,
} from "../drafts/versioned.ts";
import { Version } from "../drafts/schemas.ts";
import { CommandError } from "../errors.ts";
import { bundleOf, functionsUsedBy } from "../apps/functions.ts";
import { functionFile } from "../functions/shared.ts";
import { checkFunction } from "../functions/run.ts";
import {
  FunctionDraft,
  FunctionDraftBody,
  WORKSPACE_NAME,
  WorkspaceFunction,
} from "../functions/schema.ts";
import { describeSource, usesOf, type Described } from "../functions/source.ts";
import { FUNCTION_DRAFTS, FUNCTION_PUBLISHERS, seesDraft } from "../functions/stored.ts";
import { functionUserNames } from "../model-use-names.ts";
import { repoText } from "../repo/files.ts";

const { Drafted, Named, Kept } = draftShapes(
  { function: Type.String({ pattern: WORKSPACE_NAME }) },
  { draft: FunctionDraft.properties, body: FunctionDraftBody.properties },
);

const Planned = {
  name: Type.String(),
  signature: Type.String(),
  uses: Type.Array(Type.String(), { description: "The functions it uses." }),
  usedBy: Type.Array(Type.String(), {
    description: "What uses the published one, and changes with it when this is published.",
  }),
  changes: Type.Boolean({ description: "True when publishing changes a published function." }),
};

/** What the source says of itself, or a refusal that says what it leaves out. */
function described(source: string): Described {
  const found = describeSource(source);
  if ("problems" in found) {
    throw new CommandError("invalid_input", found.problems.join(" "));
  }
  return found;
}

async function planned(context: Context, { name, source }: FunctionDraft) {
  const { signature } = described(source);
  const [published, usedBy] = await Promise.all([
    repoText(context.repoDir, functionFile(name)),
    functionUserNames(context, name),
  ]);
  return { name, signature, uses: usesOf(source), usedBy, changes: published !== undefined };
}

export const functionDraft = defineCommand({
  name: "function.draft",
  description:
    "Saves a draft of a Python function for everyone here, once it loads in the sandbox, in place of the draft it had. Editors draft their own. Try it with function.run and draft: true. A developer or an admin publishes it with draft.publish and kind function, and until then only they and its author see it.",
  guidance:
    "Use when the person wants to keep a calculation and run it again, or asks for a function. Read a built-in close to it with function.get first, and test the draft with function.run before you offer it.",
  input: Drafted,
  output: Type.Object({ ...Planned, version: Version }),
  effects: "write",
  draft: true,
  role: "editor",
  orAdmin: true,
  orSupport: true,
  mcp: "developer",
  run: async ({ version: expected, ...definition }, context) => {
    const plan = await planned(context, definition);
    const bundle = await bundleOf(context, definition, true);
    const problem = await checkFunction(context, definition.name, bundle);
    if (problem !== undefined) {
      throw new CommandError("invalid_input", `${definition.name} doesn't load: ${problem}`);
    }
    const version = await saveDraft(FUNCTION_DRAFTS, context, { definition, expected });
    return { result: { ...plan, version } };
  },
});

const withEnding = (text: string): string => (text.endsWith("\n") ? text : `${text}\n`);

/** Refuses a function that uses one nobody has published, since everyone's runs would fail. */
async function checkPublishedUses(context: Context, { name, source }: FunctionDraft) {
  try {
    await functionsUsedBy(context, source, { from: name });
  } catch (error) {
    if (error instanceof CommandError && error.code === "not_found") {
      throw new CommandError(
        "invalid_input",
        `${name} can't be published yet. ${error.message} Publish a function it uses first, with draft.publish.`,
      );
    }
    throw error;
  }
}

const publish: DraftStep = {
  output: Type.Object({ ...Planned, file: Type.String() }),
  run: async (call, context) => {
    const kept = await readDraft(FUNCTION_DRAFTS, context, call.name);
    mustBeVersion(kept, namedVersion(call));
    const { definition } = kept;
    const file = functionFile(definition.name);
    return changeRepoFile(
      context,
      file,
      async (before) => {
        mustBeVersion(await readDraft(FUNCTION_DRAFTS, context, call.name), kept.version);
        await checkPublishedUses(context, definition);
        return {
          text: withEnding(definition.source),
          message: `${before === undefined ? "Add" : "Change"} function ${definition.name}`,
          result: { ...(await planned(context, definition)), file },
        };
      },
      async (held) => {
        await clearPublished(FUNCTION_DRAFTS, context, kept, held);
      },
    );
  },
};

const summaryIn = ({ source }: FunctionDraft) => ({ summary: described(source).summary });

const base = keptKind<FunctionDraft>({
  approval: {
    guidance:
      "Read the draft with draft.get, tell the person what it does, then run draft.publish with that version.",
    summary: summaryOf(FUNCTION_DRAFTS, async ({ definition }, context) => {
      const { changes, usedBy } = await planned(context, definition);
      const reach = usedBy.length === 0 ? "" : ` It changes ${usedBy.join(", ")} too.`;
      return `${changes ? "Changes" : "Adds"} the function ${definition.name} for everyone.${reach}`;
    }),
  },
  drafts: FUNCTION_DRAFTS,
  unpreviewed: "try it with function.run and draft: true, and read it with draft.get",
  Named,
  Kept,
  orAdmin: true,
  listed: {
    fields: { summary: Type.String() },
    of: summaryIn,
  },
});

/** The kind for draft.*, which shows an editor only the drafts they made. */
export const functionKind: KeptKind = {
  ...base,
  editors: true,
  publish,
  get: async (context, name) => {
    const kept = await readDraft(FUNCTION_DRAFTS, context, name);
    if (!seesDraft(context, kept)) {
      throw missingDraft(FUNCTION_DRAFTS, name);
    }
    return kept;
  },
  list: async (context) => {
    const seen = (await listDrafts(FUNCTION_DRAFTS, context)).filter((each) =>
      seesDraft(context, each),
    );
    return seen.map(({ name, definition, by, at, version }) => ({
      kind: "function",
      name,
      ...summaryIn(definition),
      by,
      at,
      version,
    }));
  },
  discard: async (context, named) => {
    if (!seesDraft(context, await readDraft(FUNCTION_DRAFTS, context, named.name))) {
      throw missingDraft(FUNCTION_DRAFTS, named.name);
    }
    return base.discard(context, named);
  },
};

export const functionRemove = defineCommand({
  name: "function.remove",
  description:
    "Removes a published function from the client repo and commits the change as the person. Developers and admins only. Refused while another function or an app uses it. One Dipper ships can't be removed.",
  input: Type.Object({ name: WorkspaceFunction }, { additionalProperties: false }),
  output: Type.Object({ file: Type.String() }),
  effects: "write",
  ...FUNCTION_PUBLISHERS,
  mcp: "developer",
  run: async ({ name }, context) => {
    const gone = (): CommandError =>
      new CommandError(
        "not_found",
        `There is no published function named ${name}. See them with function.list.`,
      );
    const unused = async (): Promise<void> => {
      const users = await functionUserNames(context, name);
      if (users.length > 0) {
        throw new CommandError(
          "invalid_input",
          `${name} is used by ${users.join(", ")}. Change those first, with function.draft, app.edit or app.custom.edit.`,
        );
      }
    };
    const file = functionFile(name);
    return {
      result: await removeRepoFile(context, file, `Remove function ${name}`, gone, unused),
    };
  },
});
