// source.pipe.test (concept/connectors.md#the-draft): tries one Python resource of a pipe's draft
// offline, in the sandbox, against pages saved from the API's docs or an earlier check. The run has
// no network and no key, so nothing reaches the API: each request the code makes is answered by a
// saved page. The code runs under Dipper Connectors' own rules, which its contract publishes, so code that
// passes here isn't refused there for an import or for reaching into Python.
import Type, { type Static } from "typebox";
import { Value } from "typebox/value";
import { defineCommand } from "../command.ts";
import { ReadVersion, Version } from "../drafts/schemas.ts";
import { mustBeVersion, readDraft } from "../drafts/versioned.ts";
import { CommandError } from "../errors.ts";
import { sandboxUnavailableError } from "../sandbox/unavailable.ts";
import { PIPE_DRAFTS } from "../pipes/stored.ts";
import { calculationTurn } from "../sandbox/turns.ts";
import { readPipeCodeRules, type PipeCodeRules } from "../toolkit/library.ts";
import { sourcesOf } from "../sources/setup.ts";
import { strict } from "../strict.ts";
import { FOR_AUTHORS, ONLY } from "./roles.ts";
import { NamedPipe, type PipeDraft } from "../pipes/schema.ts";
import { parsedJson } from "../json.ts";

/** The most the saved pages may hold together, so a trial fits in a run. */
const MAX_PAGES_BYTES = 1024 * 1024;

const Page = Type.Object(
  {
    method: Type.Optional(Type.Enum(["GET", "POST"], { description: "GET unless said." })),
    path: Type.String({
      minLength: 1,
      maxLength: 500,
      description: "The path the code asks for, as it writes it, such as tickets.",
    }),
    params: Type.Optional(
      Type.Record(Type.String(), Type.Unknown(), {
        description: "The request's params this page answers. Left out, it answers any.",
      }),
    ),
    status: Type.Optional(Type.Integer({ minimum: 100, maximum: 599 })),
    headers: Type.Optional(Type.Record(Type.String(), Type.String())),
    json: Type.Optional(Type.Unknown({ description: "The body, as JSON." })),
    text: Type.Optional(Type.String({ description: "The body as text, for CSV or XML." })),
  },
  strict,
);

/** What the trial says, as the run's answer holds it. */
const Tried = Type.Object({
  rows: Type.Integer({ description: "The rows the function yielded, at most 1,000." }),
  columns: Type.Record(Type.String(), Type.String(), {
    description: "Each column and the type its values have.",
  }),
  sample: Type.Array(Type.Record(Type.String(), Type.Unknown()), {
    description: "Up to 5 rows, from the pages you saved.",
  }),
  requests: Type.Array(
    Type.Object({ method: Type.String(), path: Type.String(), params: Type.String() }),
    { description: "Each request the code made, in order." },
  ),
  capped: Type.Boolean({ description: "True when it stopped at 1,000 rows." }),
});

/** What the code may import, name and send, as Dipper Connectors would hold it to. */
const trialRules = (
  { client, reads = [], python }: PipeDraft,
  { imports, onlyReads }: PipeCodeRules,
): Readonly<Record<string, unknown>> => ({
  settings: python?.settings ?? [],
  imports,
  ...(onlyReads ? { base_url: client.base_url, reads } : {}),
});

/** The script a trial runs: Dipper's harness, with the trial as JSON. */
function scriptFor(trial: Readonly<Record<string, unknown>>): string {
  // A JSON string is a Python string too, so the trial goes in as one literal.
  const spec = JSON.stringify(JSON.stringify(trial));
  return [
    "import dipper",
    "from dipper_data_core.sandbox.pipe_code import try_out",
    `dipper.answer(try_out(${spec}))`,
  ].join("\n");
}

/** A trial's answer, parsed, or why the run has none. */
function triedOf(answer: string | undefined): Static<typeof Tried> {
  const value = parsedJson(answer ?? "");
  if (!Value.Check(Tried, value)) {
    throw new CommandError("upstream", "The trial ended without saying what the code yielded.");
  }
  return value;
}

export const sourcePipeTest = defineCommand({
  name: "source.pipe.test",
  description: `Tries one Python resource of a pipe's draft offline and returns the rows its function yields. ${ONLY} It runs in the sandbox with no network and no key: each request the code makes is answered by the first unused page you give with that method, path, and params, and a request no page answers stops the trial. Save the pages from the API's docs or from an earlier check's sample rows, never from the API itself. The code runs under Dipper Connectors' rules, so an import, a name, or a POST Dipper Connectors would refuse fails here first. since and until are the times the function is asked for, as a load gives them, written as the resource's initial_value is. Nothing loads: draft.check does that, against the API.`,
  guidance:
    "Use after source.pipe.draft whenever the draft holds code, before draft.check: one call for each resource that names a function, with pages for its sign-in, each page of rows, and the last page.",
  input: Type.Object(
    {
      pipe: NamedPipe.properties.pipe,
      version: ReadVersion,
      resource: Type.String({ description: "The resource to try, which names a function." }),
      pages: Type.Array(Page, { maxItems: 50 }),
      since: Type.Optional(Type.Union([Type.String(), Type.Number()])),
      until: Type.Optional(Type.Union([Type.String(), Type.Number()])),
    },
    strict,
  ),
  output: Type.Object({
    pipe: Type.String(),
    resource: Type.String(),
    version: Version,
    ...Tried.properties,
  }),
  // Like a code run, a trial never replays. It changes nothing, so the agent runs it unasked.
  effects: "write",
  draft: true,
  ...FOR_AUTHORS,
  run: async ({ pipe, version: expected, resource, pages, since, until }, context) => {
    if (context.sandbox === undefined) {
      throw sandboxUnavailableError(context, "Offline pipe tests");
    }
    const kept = await readDraft(PIPE_DRAFTS, context, pipe);
    mustBeVersion(kept, expected);
    const { code, resources } = kept.definition;
    const named = resources.find((each) => each.name === resource)?.python;
    if (code === undefined || named === undefined) {
      throw new CommandError(
        "invalid_input",
        `${resource} names no Python function in ${pipe}'s draft. Only a resource with python is tried here.`,
      );
    }
    if (Buffer.byteLength(JSON.stringify(pages)) > MAX_PAGES_BYTES) {
      throw new CommandError("invalid_input", "The pages hold more than 1 MB. Save fewer rows.");
    }
    const trial = {
      ...trialRules(kept.definition, await readPipeCodeRules(sourcesOf(context))),
      code,
      function: named,
      pages,
      since: since ?? null,
      until: until ?? null,
    };
    const { done } = await calculationTurn(context.sandbox, context.person.email, {
      code: scriptFor(trial),
      signal: context.signal,
      // The harness calls no command, and the pipe's code has no way to.
      call: async () =>
        Promise.resolve({
          ok: false,
          error: { code: "forbidden", message: "A trial of a pipe's code calls no commands." },
        }),
    });
    if (done.error !== undefined) {
      throw new CommandError("invalid_input", `The code stopped:\n${done.error}`);
    }
    return { result: { pipe, resource, version: kept.version, ...triedOf(done.answer) } };
  },
});
