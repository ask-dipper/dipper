// Only the fields a tool or prompt uses on this computer. The browser carries
// calls to the server, which constructs the actual Context for each one.
import {
  commandSummary,
  commandsFor,
  listCommands,
  runCommand,
  type Context,
  type Envelope,
} from "@dipper/core";
import type { CsvFile } from "../browser.ts";
import { FileRefused } from "../errors.ts";
import Type, { type Static } from "typebox";
import { Value } from "typebox/value";
import { supportCommand, type Workspace } from "./commands.ts";

interface Remote extends Pick<
  Context,
  "person" | "timezone" | "origin" | "chartResult" | "signal" | "surface"
> {
  readonly workspace: Workspace;
  readonly web?: true;
  readonly hosts?: readonly string[];
}

export type AgentContext = Context | Remote;

const Profile = Type.Object({
  email: Type.String(),
  admin: Type.Boolean(),
  support: Type.Boolean(),
  role: Type.Literal("developer"),
  groups: Type.Array(Type.String()),
  timezone: Type.String(),
  web: Type.Boolean(),
});

export async function remoteContext(workspace: Workspace, email: string): Promise<Remote> {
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
    surface: { name: "chat" },
    person: {
      email,
      role,
      groups,
      ...(support ? { support: true, admin: false } : { support: false, admin }),
    },
    timezone,
    ...(web ? { web: true } : {}),
  };
}

export function catalog(as: AgentContext): ReturnType<typeof listCommands> {
  return "workspace" in as
    ? commandsFor(as).map((command) => ({ name: command.name, about: commandSummary(command) }))
    : listCommands(as);
}

const ChartRef = Type.Object({ source: Type.Object({ ref: Type.String() }) });
const WebRead = Type.Object({ url: Type.String() });

function allowedHost(as: Remote, input: unknown): boolean {
  const host = Value.Check(WebRead, input) ? URL.parse(input.url)?.host.toLowerCase() : undefined;
  return host !== undefined && as.hosts?.includes(host) === true;
}

/** Only a saved answer from Ask or an already approved host can authorize a call. */
export async function runAs(
  name: string,
  input: unknown,
  as: AgentContext,
  answered = false,
): Promise<Envelope> {
  if (!("workspace" in as)) {
    return runCommand(name, input, as);
  }
  as.signal?.throwIfAborted();
  const chart =
    name === "answer.chart" && Value.Check(ChartRef, input)
      ? await as.chartResult?.(input.source.ref)
      : undefined;
  return supportCommand(as.workspace, name, input, {
    conversation: as.origin?.conversation,
    confirmed: name === "web.read" ? allowedHost(as, input) : answered,
    chart,
  });
}

const Prompt = Type.Object(
  {
    brand: Type.Optional(Type.String()),
    skills: Type.Optional(Type.String()),
  },
  { additionalProperties: false },
);

export async function remotePrompt(workspace: Workspace): Promise<Static<typeof Prompt>> {
  const reply = await workspace.post("__prompt", {});
  if (!Value.Check(Prompt, reply)) {
    throw new Error("Could not load the workspace context.");
  }
  return reply;
}

const Shown = Type.Object(
  {
    title: Type.Optional(Type.String()),
    summary: Type.Optional(Type.String()),
    sheets: Type.Optional(Type.Array(Type.Tuple([Type.String(), Type.String()]))),
  },
  { additionalProperties: false },
);

export async function remoteShown(
  workspace: Workspace,
  name: string,
  input: unknown,
): Promise<{
  title: string | undefined;
  summary: string | undefined;
  sheets?: ReadonlyMap<string, string>;
}> {
  const value = await workspace.post("__shown", { name, input });
  if (!Value.Check(Shown, value)) {
    throw new Error("Could not review this change.");
  }
  return {
    title: value.title,
    summary: value.summary,
    ...(value.sheets === undefined ? {} : { sheets: new Map(value.sheets) }),
  };
}

const FileNotes = Type.Array(Type.Object({ type: Type.Literal("text"), text: Type.String() }));

export async function remoteFiles(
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
