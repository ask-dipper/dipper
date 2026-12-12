// Jev ranks the opening request once. Only the local command catalogue supplies prompt text.
import {
  decisionSettings,
  listCommands,
  runCommand,
  typesafeDecider,
  type Context,
  type Decider,
} from "@dipper/core";
import Type, { type Static } from "typebox";
import { strict, type Manifest } from "./manifest.ts";

type DiscoveryMode = NonNullable<Manifest["experiment"]["variants"][number]["discovery"]>;
type Mode = Exclude<DiscoveryMode, "standard">;
const limits = { ranked: 0, "preload-one": 1, "preload-three": 3 };
const excluded = new Set(["command.list", "command.describe", "discover", "query.run"]);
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
    status: Type.Enum(["ok", "timeout", "network", "http", "malformed"]),
    ms: Type.Number({ minimum: 0 }),
    inputTokens: Type.Optional(Type.Integer({ minimum: 0 })),
    picks: Type.Array(Pick, { maxItems: 3 }),
    target: Type.Optional(Type.String()),
  },
  strict,
);
export type Discovery = Static<typeof Discovery>;

export function discoveryDecider(
  variants: Manifest["experiment"]["variants"],
): Decider | undefined {
  if (!variants.some((v) => v.discovery !== undefined && v.discovery !== "standard")) {
    return undefined;
  }
  const { decisions } = decisionSettings();
  if (!decisions) {
    throw new Error("Jev discovery needs DIPPER_TYPESAFE_API_KEY. No experiment started.");
  }
  return typesafeDecider({ key: decisions.key, model: "jev-1.14.0" }, { timeoutMs: 1000 });
}

function candidates(context: Context) {
  return listCommands(context)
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

async function preload(context: Context, picks: Discovery["picks"], limit: number) {
  const schemas: string[] = [];
  for (const item of picks.slice(0, limit)) {
    const response = await runCommand("command.describe", { name: item.name }, context);
    if (response.ok) {
      item.preloaded = true;
      schemas.push(JSON.stringify(response.result));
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
          "These are the command.describe results already retrieved for you. There is no need to request the same descriptions again. Still look up individual ops and follow all command-set rules.",
          ...schemas,
        ]
      : []),
  ].join("\n");
}
export async function suggest(
  mode: Mode,
  ask: string,
  context: Context,
  decide: Decider,
): Promise<{ instructions: string; report: Discovery }> {
  const start = performance.now();
  const choices = candidates(context);
  const result = await decide({
    state: ask,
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
  const schemas = await preload(context, picks, limits[mode]);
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
