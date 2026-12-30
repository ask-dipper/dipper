// Opt-in AI clustering over a person's unclustered post-consent workflows.
// Uses the metered fast model (askQuick) over sanitized command+subject metadata only.
import Type, { type Static } from "typebox";
import { Value } from "typebox/value";
import type { Context } from "../command.ts";
import { classifyPattern, inferCadence, localPartsOf } from "../discovery/cadence.ts";
import type { DiscoveryConfig, SuggestionKind } from "../discovery/settings.ts";
import type { SubjectRef } from "../repo/subject.ts";
import { strict } from "../strict.ts";
import { chatOffNow } from "./chat-off.ts";
import { withWriter } from "./generation.ts";
import { askQuick } from "./quick.ts";

export interface ClusterableWorkflow {
  readonly subjects: readonly SubjectRef[];
  /** The same for each request that ran the same commands on the same things. */
  readonly print: string;
  readonly at: string;
  readonly commands: readonly string[];
  readonly labels: readonly string[];
}

export interface ClusterCandidate {
  readonly patternKey: string;
  readonly kind: SuggestionKind;
  readonly source: "ai_cluster";
  readonly title: string;
  readonly summary: string;
  readonly count: number;
  readonly dates: readonly string[];
  readonly schedule?: string;
  readonly commands: readonly string[];
  /** Everything the title and summary may name. Neither is shown to someone who can't read it all. */
  readonly subjects: readonly SubjectRef[];
}

const ClusterAnswer = Type.Object(
  {
    clusters: Type.Array(
      Type.Object(
        {
          title: Type.String({ minLength: 1, maxLength: 80 }),
          summary: Type.String({ minLength: 1, maxLength: 200 }),
          indices: Type.Array(Type.Integer({ minimum: 0 }), { minItems: 2 }),
        },
        strict,
      ),
      { maxItems: 5 },
    ),
  },
  strict,
);

const MAX_ITEMS = 80;
const TIME_LIMIT_MS = 10_000;

const RULES = `You group repeated data-platform workflows for one person so Dipper can suggest turning repeated work into a reusable skill or routine.
Each row is one request with its timestamp, command names, and subject labels.
Group rows ONLY when they clearly represent the same recurring kind of work (for example, checking similar metrics or reports with slight variations).
Do not invent patterns from unrelated commands. Return an empty clusters array when nothing clearly repeats.
Give each cluster a short, plain title (no command names or IDs) and a one-sentence summary of the repeated work.`;

const CLUSTER = "cluster:";
const printsIn = (key: string): string[] =>
  key.startsWith(CLUSTER) ? key.slice(CLUSTER.length).split(".") : [];

/**
 * Names a group by the work in it, since the AI words the same group differently each time. One
 * that shares half its kinds of work with a group already known is that group, so it isn't
 * suggested again under a new name.
 */
function clusterKey(picked: readonly ClusterableWorkflow[], known: readonly string[]): string {
  const prints = [...new Set(picked.map(({ print }) => print.slice(0, 8)))].toSorted();
  const same = known.find((key) => {
    const old = printsIn(key);
    const shared = old.filter((print) => prints.includes(print)).length;
    return shared > 0 && shared * 2 >= Math.min(old.length, prints.length);
  });
  return same ?? `${CLUSTER}${prints.join(".")}`;
}

function subjectsOf(picked: readonly ClusterableWorkflow[]): SubjectRef[] {
  const all = picked.flatMap(({ subjects }) => subjects);
  return [...new Map(all.map((ref) => [`${ref.kind}:${ref.id}`, ref])).values()];
}

function toClusterCandidates(
  raw: Static<typeof ClusterAnswer>,
  items: readonly ClusterableWorkflow[],
  { timezone, config, known }: { timezone: string } & Grouping,
): ClusterCandidate[] {
  const found: ClusterCandidate[] = [];
  for (const cluster of raw.clusters) {
    const picked = [...new Set(cluster.indices)]
      .map((index) => items[index])
      .filter((item): item is ClusterableWorkflow => item !== undefined);
    if (picked.length < config.minCount) {
      continue;
    }
    const instants = picked.map((item) => item.at);
    const cadence = inferCadence(instants, timezone, config);
    const classified = classifyPattern(cadence, config);
    if (classified === undefined) {
      continue;
    }
    const commands = [...new Set(picked.flatMap((item) => item.commands))].toSorted();
    const dates = [...new Set(instants.map((iso) => localPartsOf(iso, timezone).day))].toSorted();
    found.push({
      patternKey: clusterKey(picked, known),
      kind: classified.kind,
      source: "ai_cluster",
      title: cluster.title.trim(),
      summary: cluster.summary.trim(),
      count: picked.length,
      dates,
      ...(classified.schedule === undefined ? {} : { schedule: classified.schedule }),
      commands,
      subjects: subjectsOf(picked),
    });
  }
  return found;
}

interface Grouping {
  readonly config: DiscoveryConfig;
  /** The keys of suggestions already kept, so a group keeps the one it had. */
  readonly known: readonly string[];
}

/**
 * Optionally clusters unclustered workflows using the workspace's fast AI model when
 * `discovery.ai_clustering` is enabled. Returns [] when disabled, unavailable, or on error.
 */
export async function clusterWorkflows(
  ctx: Context,
  workflows: readonly ClusterableWorkflow[],
  { config, known }: Grouping,
): Promise<ClusterCandidate[]> {
  if (
    !config.aiClustering ||
    workflows.length < config.minCount ||
    ctx.quickWriter === undefined ||
    ctx.ledger === undefined ||
    (await chatOffNow(ctx)) === "off"
  ) {
    return [];
  }
  const items = workflows.slice(-MAX_ITEMS);
  const data = JSON.stringify(
    items.map((item, index) => ({
      index,
      at: item.at,
      commands: item.commands,
      labels: item.labels,
    })),
  );
  const quick = { ctx, ledger: ctx.ledger, writer: ctx.quickWriter };
  const run = async () =>
    askQuick(
      quick,
      "ask",
      {
        rules: RULES,
        ask: `Find groups of at least ${String(config.minCount)} similar workflows.`,
        source: "discovery.cluster",
        data,
        answer: ClusterAnswer,
        maxTokens: 600,
        ms: TIME_LIMIT_MS,
      },
      (value) =>
        Value.Check(ClusterAnswer, value)
          ? { value }
          : { problems: ["Return { clusters: [{ title, summary, indices }] }."] },
    );
  const reply = ctx.libraryDir === undefined ? await run() : await withWriter(ctx.libraryDir, run);
  if (!("value" in reply)) {
    return [];
  }
  return toClusterCandidates(reply.value, items, { timezone: ctx.timezone, config, known });
}
