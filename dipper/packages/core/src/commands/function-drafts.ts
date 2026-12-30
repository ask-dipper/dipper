// function.draft and function.remove, and how draft.* keeps and publishes a function
// (concept/functions.md#who-writes-them). An editor drafts their own. A developer or an admin
// publishes one, which commits functions/<name>.py as them.
import Type from "typebox";
import { changeRepoFile, removeRepoFile } from "../model/change-repo.ts";
import { defineCommand, type Context } from "../command.ts";
import { CODE_PUBLISHERS } from "../drafts/authored.ts";
import {
  authoredKind,
  draftShapes,
  namedVersion,
  type DraftStep,
  type KeptKind,
} from "../drafts/kind.ts";
import { clearPublished, mustBeVersion, readDraft, saveDraft } from "../drafts/versioned.ts";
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
import {
  changesServers,
  connectionsIn,
  describeSource,
  serversIn,
  usesOf,
  type Described,
} from "../functions/source.ts";
import { functionDrafts } from "../functions/stored.ts";
import { functionUserNames } from "../model-use-names.ts";
import { repoText } from "../repo/files.ts";

const DRAFTS = functionDrafts.drafts;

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
  connections: Type.Array(Type.String(), {
    description: "The connections it reads outside APIs through.",
  }),
  servers: Type.Array(Type.String(), {
    description: "The MCP servers it uses, with the sign-in of whoever runs it.",
  }),
  changesServers: Type.Boolean({
    description: "True when it asks one of those servers for changes, which function.apply makes.",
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
  return {
    name,
    signature,
    uses: usesOf(source),
    usedBy,
    connections: connectionsIn(source),
    servers: serversIn(source),
    changesServers: changesServers(source),
    changes: published !== undefined,
  };
}

const withEnding = (text: string): string => (text.endsWith("\n") ? text : `${text}\n`);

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
  run: async ({ version: expected, name, source }, context) => {
    // As it is once published, so a routine that runs the draft goes on when it is.
    const definition = { name, source: withEnding(source) };
    const plan = await planned(context, definition);
    const bundle = await bundleOf(context, definition, true);
    const problem = await checkFunction(context, definition.name, bundle);
    if (problem !== undefined) {
      throw new CommandError("invalid_input", `${definition.name} doesn't load: ${problem}`);
    }
    const version = await saveDraft(DRAFTS, context, { definition, expected });
    return { result: { ...plan, version } };
  },
});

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
    const kept = await readDraft(DRAFTS, context, call.name);
    mustBeVersion(kept, namedVersion(call));
    const { definition } = kept;
    const file = functionFile(definition.name);
    return changeRepoFile(
      context,
      file,
      async (before) => {
        mustBeVersion(await readDraft(DRAFTS, context, call.name), kept.version);
        await checkPublishedUses(context, definition);
        return {
          text: withEnding(definition.source),
          message: `${before === undefined ? "Add" : "Change"} function ${definition.name}`,
          result: { ...(await planned(context, definition)), file },
        };
      },
      async (held) => {
        await clearPublished(DRAFTS, context, kept, held);
      },
    );
  },
};

/** The kind for draft.*, which shows an editor only the drafts they made. */
export const functionKind: KeptKind = {
  ...authoredKind({
    guidance:
      "Read the draft with draft.get, tell the person what it does, then run draft.publish with that version.",
    reach: planned,
    drafts: DRAFTS,
    unpreviewed: "try it with function.run and draft: true, and read it with draft.get",
    Named,
    Kept,
    listed: {
      fields: { summary: Type.String() },
      of: ({ source }) => ({ summary: described(source).summary }),
    },
  }),
  publish,
};

export const functionRemove = defineCommand({
  name: "function.remove",
  description:
    "Removes a published function from the client repo and commits the change as the person. Developers and admins only. Refused while another function, an app or an alert uses it. One Dipper ships can't be removed.",
  input: Type.Object({ name: WorkspaceFunction }, { additionalProperties: false }),
  output: Type.Object({ file: Type.String() }),
  effects: "write",
  ...CODE_PUBLISHERS,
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
          `${name} is used by ${users.join(", ")}. Change those first, with function.draft, app.edit, app.custom.edit or routine.update.`,
        );
      }
    };
    const file = functionFile(name);
    return {
      result: await removeRepoFile(context, file, `Remove function ${name}`, gone, unused),
    };
  },
});
