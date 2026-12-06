// The source.pipe.draft command and the pipe's registration in the versioned draft commands.
import Type from "typebox";
import { defineCommand, type Context } from "../command.ts";
import { developerKept } from "../drafts/checks.ts";
import type { KeptKind } from "../drafts/kind.ts";
import { ReadVersion, Version } from "../drafts/schemas.ts";
import { saveDraft, unsummed } from "../drafts/versioned.ts";
import { CommandError } from "../errors.ts";
import { PIPE_CHECKING, pipeCheck } from "../pipes/check-draft.ts";
import { PUBLISHED_VERSION } from "../pipes/checks.ts";
import {
  PipeDraft,
  pipeCodeFile,
  pipeFile,
  pipeProblems,
  pipeText,
  secretsOf,
} from "../pipes/draft.ts";
import { mustNotShadow } from "../pipes/keys.ts";
import { sourcePipePublish } from "../pipes/publish-draft.ts";
import { KeptPipeDraft, NamedPipe } from "../pipes/schema.ts";
import { PIPE_DRAFTS } from "../pipes/stored.ts";
import { readLibrary, readPipeCodeRules } from "../sources/library.ts";
import { FOR_AUTHORS, ONLY } from "./roles.ts";

/** Refuses a draft that breaks Pipelines' rules, or takes a library source's name. */
async function mustBeValid(context: Context, draft: PipeDraft): Promise<void> {
  const problems = pipeProblems(draft);
  if (problems.length > 0) {
    throw new CommandError("invalid_input", problems.join(" "));
  }
  if (context.sources === undefined) {
    return;
  }
  mustNotShadow(await readLibrary(context.sources), draft.pipe);
  if (draft.code !== undefined && (await readPipeCodeRules(context.sources)) === undefined) {
    throw new CommandError(
      "not_set_up",
      "This Pipelines version runs a pipe's settings only, not Python. Draft the pipe as settings, or upgrade Pipelines.",
    );
  }
}

export const sourcePipeDraft = defineCommand({
  name: "source.pipe.draft",
  description: `Checks one of the client's own pipes, for a tool Pipelines' library doesn't cover, and saves it as that pipe's draft, replacing the draft it had. ${ONLY} A pipe is dlt's REST API settings: client (base_url, auth, headers, paginator), resource_defaults, and resources, as dlt's rest_api source takes them, plus hosts, every host it may reach, and keys, the key form's fields. A secret is never written: auth names it as { setting: <name> }, and keys gives that setting a label and where to find it. base_url is https on one of hosts, and nothing else may hold an address. Only where the settings can't describe a resource, such as a sign-in that trades a secret for a token, a GraphQL body, or a file to parse, the resource names a function with python and code holds it. Returns the file publishing would write, pipes/<pipe>.yaml in the client repo, with pipes/<pipe>.py for its code, and the draft's new version. It loads nothing: draft.check does.`,
  guidance:
    "Use when someone wants to load a tool that source.list doesn't have. Read the tool's API docs or OpenAPI spec with web.read first, and draft settings. Write code only for a resource the settings can't describe, say why, and try it with source.pipe.test before draft.check.",
  input: Type.Object(
    { ...PipeDraft.properties, version: ReadVersion },
    { additionalProperties: false },
  ),
  output: Type.Object({
    pipe: Type.String(),
    file: Type.String({ description: "The pipe's file in the client repo." }),
    text: Type.String({ description: "The file as publishing would write it." }),
    code_file: Type.Optional(
      Type.String({ description: "Its Python file, when a resource names a function." }),
    ),
    settings: Type.Array(Type.String(), {
      description: "The settings its sign-in names, which its key form asks for.",
    }),
    version: Version,
  }),
  effects: "write",
  // Nothing reads a draft, and the person sees it before it is published, so the in-app agent
  // saves one without asking.
  draft: true,
  ...FOR_AUTHORS,
  run: async ({ version: expected, ...draft }, context) => {
    await mustBeValid(context, draft);
    const version = await saveDraft(PIPE_DRAFTS, context, { definition: draft, expected });
    const result = {
      pipe: draft.pipe,
      file: pipeFile(draft.pipe),
      text: pipeText(draft),
      ...(draft.code === undefined ? {} : { code_file: pipeCodeFile(draft.pipe) }),
      settings: secretsOf(draft),
      version,
    };
    return { result };
  },
});

const pipeKept = developerKept({
  approval: {
    guidance:
      "Check the pipe with draft.check, then run draft.publish with the version whose check loaded.",
    summary: unsummed,
  },
  drafts: PIPE_DRAFTS,
  key: "pipe",
  singular: "pipe",
  unpreviewed: "draft.check.get shows what its check loaded",
  Named: NamedPipe,
  Kept: KeptPipeDraft,
  listing: {
    fields: { hosts: Type.Array(Type.String()) },
    of: ({ hosts }: PipeDraft) => ({ hosts }),
  },
  checking: {
    ...PIPE_CHECKING,
    // A check of the pipe as published, source.pipe.diagnose's, isn't the draft's.
    runs: async ({ pipeChecks: checks, signal }, pipe) => {
      const latest = await checks?.latest(pipe, signal);
      return latest === undefined || latest.version === PUBLISHED_VERSION ? [] : [latest.run];
    },
  },
});

/** A pipe's drafts, as the draft.* commands take them. A pipe has no preview: its check shows it. */
export const pipeKind: KeptKind = { ...pipeKept, check: pipeCheck, publish: sourcePipePublish };
