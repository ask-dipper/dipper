// Only the fields a tool or prompt uses on this computer. The browser carries
// calls to the server, which constructs the actual Context for each one.
import { maskContacts, type Context, type Envelope } from "@dipper/core";
import { Weekday } from "@dipper/core/browser";
import type { CsvFile } from "../browser.ts";
import { FileRefused } from "../errors.ts";
import Type, { type Static } from "typebox";
import { Value } from "typebox/value";
import { supportCommand, workspaceRefusal, type Workspace } from "./commands.ts";
import type { CallContext, ChatBackend, WritePreview } from "../runtime.ts";
import { workspacePrompt } from "./prompt.ts";
import { WORKSPACE } from "../sections/rules.ts";
import { writePreview as hostedPreview } from "../write-preview.ts";

interface Remote extends Pick<
  Context,
  "person" | "timezone" | "origin" | "chartResult" | "signal" | "surface" | "withoutNote"
> {
  readonly weekStart?: Weekday;
  readonly workspace: Workspace;
  readonly workspaceEstimates: boolean;
  readonly workspaceDagster: boolean;
  readonly workspaceLakeMoves: boolean;
  readonly workspaceSandbox: boolean;
  readonly web?: true;
}

const Profile = Type.Object({
  email: Type.String(),
  admin: Type.Boolean(),
  support: Type.Boolean(),
  role: Type.Literal("developer"),
  groups: Type.Array(Type.String()),
  timezone: Type.String(),
  weekStart: Type.Optional(Weekday),
  web: Type.Boolean(),
  estimates: Type.Optional(Type.Boolean()),
  dagster: Type.Optional(Type.Boolean()),
  sandbox: Type.Optional(Type.Boolean()),
  lakeMoves: Type.Optional(Type.Boolean()),
});

async function remoteContext(workspace: Workspace, email: string): Promise<Remote> {
  const value = await workspace.post("__profile", {});
  if (
    !Value.Check(Profile, value) ||
    value.email.toLowerCase() !== email.toLowerCase() ||
    value.admin === value.support
  ) {
    throw new Error("Check your developer sign-in and workspace version.");
  }
  const { role, admin, support, groups, timezone, web } = value;
  return {
    workspace,
    workspaceEstimates: value.estimates === true,
    workspaceDagster: value.dagster === true,
    workspaceSandbox: value.sandbox !== false,
    workspaceLakeMoves: value.lakeMoves === true,
    surface: { name: "chat" },
    person: {
      email,
      role,
      groups,
      ...(support ? { support: true, admin: false } : { support: false, admin }),
    },
    timezone,
    ...(value.weekStart === undefined ? {} : { weekStart: value.weekStart }),
    ...(web ? { web: true } : {}),
  };
}

const ChartRef = Type.Object({ source: Type.Object({ ref: Type.String() }) });
const WebRead = Type.Object({ url: Type.String() });

function allowedHost(hosts: readonly string[], input: unknown): boolean {
  const host = Value.Check(WebRead, input) ? URL.parse(input.url)?.host.toLowerCase() : undefined;
  return host !== undefined && hosts.includes(host);
}

/** Only a saved answer from Ask or an already approved host can authorize a call. */
async function runRemote(
  workspace: Workspace,
  name: string,
  input: unknown,
  as: CallContext,
  hosts: readonly string[],
  answered: boolean,
): Promise<Envelope> {
  as.signal?.throwIfAborted();
  const chart =
    name === "answer.chart" && Value.Check(ChartRef, input)
      ? await as.chartResult?.(input.source.ref)
      : undefined;
  return supportCommand(
    workspace,
    name,
    input,
    {
      conversation: as.origin?.conversation,
      ...(as.withoutNote === undefined ? {} : { withoutNote: as.withoutNote }),
      confirmed: name === "web.read" ? allowedHost(hosts, input) : answered,
      chart,
    },
    as.onCodeAsks,
  );
}

const FileNotes = Type.Array(Type.Object({ type: Type.Literal("text"), text: Type.String() }));

async function remoteFiles(
  workspace: Workspace,
  conversation: string,
  files: readonly CsvFile[],
): Promise<Static<typeof FileNotes>> {
  await workspace.check();
  const result = await workspace.post("__files", { files }, { conversation });
  if (!Value.Check(FileNotes, result) || result.length !== files.length) {
    throw new FileRefused("The workspace couldn't save the attached files.");
  }
  return result;
}

export function workspaceBackend(workspace: Workspace): ChatBackend {
  return {
    rules: { name: "workspace", text: WORKSPACE },
    offerGapTool: true,
    matchesPreview: (shown, current) => maskContacts(shown) === current,
    contextOf: async (email, hosts) => {
      const owner = await remoteContext(workspace, email);
      const approved = (await hosts?.()) ?? [];
      return {
        ...owner,
        notes: "explicit",
        writeRefusal: workspaceRefusal,
        run: async (name, input, call, answered) =>
          runRemote(workspace, name, input, call, approved, answered),
        prompt: () => workspacePrompt(workspace),
        preview: async (name, input, detail) => writePreview(owner, name, input, detail),
      };
    },
    keepFiles: async (_email, conversation, _checked, originals) =>
      remoteFiles(workspace, conversation, originals),
    skill: async (_email, name, hasText) => {
      const block = await workspace.post("__skill", { name, hasText });
      return typeof block === "string" ? block : undefined;
    },
  };
}

export const PreviewReply = Type.Object(
  {
    title: Type.Optional(Type.String()),
    summary: Type.Optional(Type.String()),
    sheets: Type.Optional(Type.Array(Type.Tuple([Type.String(), Type.String()]))),
  },
  { additionalProperties: false },
);

async function remotePreview(
  workspace: Workspace,
  name: string,
  input: unknown,
): Promise<WritePreview> {
  const value = await workspace.post("__shown", { name, input });
  if (!Value.Check(PreviewReply, value)) {
    throw new Error("Could not review this change.");
  }
  return {
    title: value.title,
    summary: value.summary,
    ...(value.sheets === undefined ? {} : { sheets: new Map(value.sheets) }),
  };
}

/** A code run with several changes shows only their names. The other questions include details. */
async function writePreview(
  as: Context | Remote,
  name: string,
  input: unknown,
  detail: "full" | "names" = "full",
): Promise<WritePreview> {
  if ("workspace" in as) {
    const preview = await remotePreview(as.workspace, name, input);
    return detail === "names" ? { ...preview, summary: undefined } : preview;
  }
  return hostedPreview(as, name, input, detail);
}
