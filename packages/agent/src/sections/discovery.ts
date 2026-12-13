// Jev scores local candidates. Never use provider text as a command or a prompt.
import { runAs } from "../command-runtime/run-as.ts";
import type { AgentContext } from "../runtime.ts";
import { listCommands, runCommand, type Context, type Decider, type Envelope } from "@dipper/core";
import Type, { type Static } from "typebox";
import { MOST_CHARACTERS } from "../hooks/judge.ts";
import { TYPED_COMMANDS } from "../command-runtime/command-names.ts";

const strict = { additionalProperties: false };
const limits = { ranked: 0, "preload-one": 1, "preload-three": 3 };
type Mode = keyof typeof limits;
const excluded = new Set(["command.list", "command.describe", ...TYPED_COMMANDS]);
const MAX_DISCOVERY_CHARACTERS = 16_000;
const Pick = Type.Object(
  {
    name: Type.String(),
    score: Type.Number({ minimum: 0, maximum: 1 }),
    preloaded: Type.Boolean(),
  },
  strict,
);
export const Discovery = Type.Object(
  {
    status: Type.Enum(["ok", "skipped", "timeout", "network", "http", "malformed"]),
    ms: Type.Number({ minimum: 0 }),
    inputTokens: Type.Optional(Type.Integer({ minimum: 0 })),
    picks: Type.Array(Pick, { maxItems: 3 }),
    target: Type.Optional(Type.String()),
  },
  strict,
);
export type Discovery = Static<typeof Discovery>;

interface Catalog {
  readonly lines: readonly { name: string; about: string }[];
  readonly describe: (name: string) => Promise<Envelope>;
}

function candidates({ lines }: Catalog) {
  return lines
    .filter((c) => !excluded.has(c.name))
    .map(({ name, about }, index) => ({
      name,
      key: `c${String(index)}`,
      question: {
        instructions: `Would a Dipper assistant likely need this command to fulfill the user's request? ${name}: ${about}`,
        yes: "Directly useful for this request.",
        no: "Unrelated or merely possible.",
      },
    }));
}

async function preload({ describe }: Catalog, picks: Discovery["picks"], limit: number) {
  const schemas: string[] = [];
  for (const item of picks.slice(0, limit)) {
    const response = await describe(item.name);
    if (!response.ok) {
      // A workspace may withdraw access or lack a command in this version.
      picks.splice(picks.indexOf(item), 1);
    } else {
      const schema = JSON.stringify(response.result);
      const section = guidance(picks, [...schemas, schema]);
      if (section.length <= MAX_DISCOVERY_CHARACTERS) {
        item.preloaded = true;
        schemas.push(schema);
      }
    }
  }
  return schemas;
}
function guidance(picks: Discovery["picks"], schemas: string[]) {
  if (!picks.length) {
    return "";
  }
  const lines = picks.map((item) => `${item.name}: ${(item.score * 100).toFixed(0)}%`);
  return [
    "Possible commands for the opening request, ranked by estimated relevance. These are suggestions, not permissions. Use any available command as appropriate.",
    ...lines,
    ...(schemas.length
      ? [
          "These are the command.describe results already retrieved for you. Do not repeat these lookups. Describe commands not included here as usual. Still look up individual ops and follow all command-set rules.",
          ...schemas,
        ]
      : []),
  ].join("\n");
}
export async function suggest(
  mode: Mode,
  ask: string,
  context: AgentContext | Context,
  decide: Decider,
): Promise<{ instructions: string; report: Discovery }> {
  return suggestFrom(
    mode,
    ask,
    {
      lines: listCommands(context),
      // Offline discovery evaluations supply a core context without a chat backend.
      describe: async (name) =>
        "run" in context
          ? runAs("command.describe", { name }, context)
          : runCommand("command.describe", { name }, context),
    },
    decide,
  );
}

async function suggestFrom(
  mode: Mode,
  ask: string,
  catalog: Catalog,
  decide: Decider,
): Promise<{ instructions: string; report: Discovery }> {
  if (ask.length > MOST_CHARACTERS || ask.trim() === "") {
    return { instructions: "", report: { status: "skipped", ms: 0, picks: [] } };
  }
  const start = performance.now();
  const choices = candidates(catalog);
  const result = await decide({
    state: ask.trim(),
    questions: Object.fromEntries(choices.map((c) => [c.key, c.question])),
  });
  if (!result.ok) {
    return {
      instructions: "",
      report: { status: result.reason, ms: performance.now() - start, picks: [] },
    };
  }
  const picks = choices
    .map((c) => ({ name: c.name, score: result.probabilities[c.key] ?? 0, preloaded: false }))
    .filter((item) => item.score >= 0.6)
    .sort((a, b) => b.score - a.score)
    .slice(0, 3);
  const schemas = await preload(catalog, picks, limits[mode]);
  return {
    instructions: guidance(picks, schemas),
    report: {
      status: "ok",
      ms: performance.now() - start,
      picks,
      ...(result.inputTokens === undefined ? {} : { inputTokens: result.inputTokens }),
    },
  };
}
