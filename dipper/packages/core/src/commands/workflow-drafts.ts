// workflow.draft and workflow.remove, and how draft.* keeps and publishes a workflow
// (concept/workflows.md#who-writes-them). It runs only what its person could run themselves, and
// asks before it changes anything, so an editor publishes their own.
import Type from "typebox";
import { defineCommand, type Command, type Commands, type Context } from "../command.ts";
import { authoredKind, draftShapes, type KeptKind } from "../drafts/kind.ts";
import { saveDraft } from "../drafts/versioned.ts";
import { Version } from "../drafts/schemas.ts";
import { CommandError } from "../errors.ts";
import { publishesOneFile } from "./one-file.ts";
import { removeRepoFile } from "../model/change-repo.ts";
import { workflowUserNames } from "../model-use-names.ts";
import { repoText } from "../repo/files.ts";
import { strict } from "../strict.ts";
import {
  aroundOf,
  mistakesIn,
  noWorkflow,
  workflowFile,
  workflowText,
} from "../workflows/files.ts";
import { NamedWorkflow, WorkflowDraftBody, WorkflowName } from "../workflows/schema.ts";
import { workflowDrafts } from "../workflows/stored.ts";

const DRAFTS = workflowDrafts.drafts;

const { Drafted, Named, Kept } = draftShapes(
  { workflow: WorkflowName },
  { draft: NamedWorkflow.properties, body: WorkflowDraftBody.properties },
);

const Planned = {
  name: Type.String(),
  steps: Type.Array(Type.String(), { description: "What each step runs, in order." }),
  usedBy: Type.Array(Type.String(), {
    description: "What runs the published one, and changes with it when this is published.",
  }),
  changes: Type.Boolean({ description: "True when publishing changes a published workflow." }),
};

async function planned(context: Context, { name, steps }: NamedWorkflow) {
  const [published, usedBy] = await Promise.all([
    repoText(context.repoDir, workflowFile(name)),
    workflowUserNames(context, name),
  ]);
  return { name, steps: steps.map(({ task }) => task), usedBy, changes: published !== undefined };
}

async function mustWork(context: Context, flow: NamedWorkflow, commands?: Commands) {
  const problems = await mistakesIn(flow, aroundOf(context.repoDir, commands));
  if (problems.length > 0) {
    throw new CommandError("invalid_input", `${flow.name} can't run. ${problems.join(" ")}`);
  }
}

const publish = publishesOneFile({
  ...{ drafts: DRAFTS, planned: Planned, plan: planned, file: workflowFile },
  ...{ text: workflowText, check: mustWork },
});

/** The kind for draft.*, which shows an editor only the drafts they made. */
export const workflowKind: KeptKind = {
  ...authoredKind({
    guidance:
      "Read the draft with draft.get, tell the person what each step does, then run draft.publish with that version.",
    reach: planned,
    drafts: DRAFTS,
    unpreviewed: "try it with workflow.run and draft: true, and read it with draft.get",
    Named,
    Kept,
    listed: {
      fields: { title: Type.String() },
      of: ({ title }) => ({ title }),
    },
  }),
  editorsPublish: true,
  publish,
};

const workflowRemove = defineCommand({
  name: "workflow.remove",
  description:
    "Removes a published workflow from the client repo and commits the change as the person. Refused while a routine or another workflow runs it. A run under way carries on.",
  input: Type.Object({ name: WorkflowName }, strict),
  output: Type.Object({ file: Type.String() }),
  effects: "write",
  role: "editor",
  mcp: "developer",
  run: async ({ name }, context) => {
    const unused = async (): Promise<void> => {
      const users = await workflowUserNames(context, name);
      if (users.length > 0) {
        throw new CommandError(
          "invalid_input",
          `${name} is run by ${users.join(", ")}. Change those first.`,
        );
      }
    };
    const file = workflowFile(name);
    const gone = (): CommandError => noWorkflow(name);
    return {
      result: await removeRepoFile(context, file, `Remove workflow ${name}`, gone, unused),
    };
  },
});

export function workflowDraftCommands(commands: Commands): Command[] {
  const workflowDraft = defineCommand({
    name: "workflow.draft",
    description:
      "Saves a draft of a workflow for everyone here, once every step checks out, in place of the draft it had. A workflow is a list of steps, each a command, a saved function or another workflow, and a step can use what an earlier one gave. Try it with workflow.run and draft: true, and publish it with draft.publish and kind workflow. Until then only its author, developers and admins see it.",
    guidance:
      "Use when the person wants the same several steps done again, on a routine or by hand. Read the guide on workflows first. Use one command or a function when that does the whole job.",
    input: Drafted,
    output: Type.Object({ ...Planned, version: Version }),
    effects: "write",
    draft: true,
    role: "editor",
    orAdmin: true,
    orSupport: true,
    mcp: "developer",
    run: async ({ version: expected, ...definition }, context) => {
      await mustWork(context, definition, commands);
      const version = await saveDraft(DRAFTS, context, { definition, expected });
      return { result: { ...(await planned(context, definition)), version } };
    },
  });
  return [workflowDraft, workflowRemove];
}
