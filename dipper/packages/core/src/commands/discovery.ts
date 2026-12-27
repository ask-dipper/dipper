// discovery.consent.get, discovery.consent.set, discovery.suggestions, and discovery.dismiss
// (#1155, #1154): independent opt-in switches and wholly configurable, repetition-first
// pattern discovery (skills & routines, activity fingerprints + opt-in AI clustering).
import Type, { type Static } from "typebox";
import { checkedAccess } from "../access/access.ts";
import { readAccessFile } from "../access/file.ts";
import { currentViewer } from "../access/subjects.ts";
import { clusterWorkflows, type ClusterableWorkflow } from "../ai-calls/discovery-cluster.ts";
import { readClientConfig } from "../client-config/file.ts";
import { defineCommand, type Context } from "../command.ts";
import {
  detectPatterns,
  type PatternCandidate,
  type WorkflowOccurrence,
} from "../discovery/patterns.ts";
import { SuggestionKind, type DiscoveryConfig } from "../discovery/settings.ts";
import { ConsentState } from "../discovery/store.ts";
import { required } from "../errors.ts";
import { SubjectId, type SubjectRef } from "../repo/subject.ts";
import { NOTHING, strict } from "../strict.ts";
import { subjectResolver } from "./subjects.ts";

async function viewerIds(context: Context) {
  const store = required(context.discovery, "Discovery store is not available.");
  const { person, principalId } = await currentViewer(context);
  const { workspaceId } = checkedAccess(await readAccessFile(context.repoDir)).file;
  return {
    store,
    workspace: required(workspaceId, "Run subject.initialize before using discovery."),
    person: required(principalId, "Run subject.initialize before using discovery."),
    email: person.email.toLowerCase(),
  };
}

export const discoveryConsentGet = defineCommand({
  name: "discovery.consent.get",
  description:
    "Returns your private opt-in choices for personal memory and pattern suggestions. Both start off and are independent.",
  input: NOTHING,
  output: ConsentState,
  effects: "read",
  mcp: false,
  role: "viewer",
  run: async (_input, context) => {
    const { store, workspace, person } = await viewerIds(context);
    return { result: await store.consent(workspace, person) };
  },
});

export const discoveryConsentSet = defineCommand({
  name: "discovery.consent.set",
  description:
    "Turns personal memory or pattern suggestions on or off independently for your account. Neither turns on the other.",
  input: Type.Object(
    {
      memory: Type.Optional(Type.Boolean()),
      routineSuggestions: Type.Optional(Type.Boolean()),
    },
    strict,
  ),
  output: ConsentState,
  effects: "write",
  mcp: false,
  role: "viewer",
  run: async ({ memory, routineSuggestions }, context) => {
    const { store, workspace, person } = await viewerIds(context);
    const patch = {
      ...(memory === undefined ? {} : { memory }),
      ...(routineSuggestions === undefined ? {} : { routineSuggestions }),
    };
    return {
      result: await store.setConsent(workspace, person, patch, context.now().toISOString()),
    };
  },
});

const SuggestionSource = Type.Enum(["analysis", "workflow", "ai_cluster"]);

const SuggestionView = Type.Object(
  {
    patternKey: Type.String(),
    kind: SuggestionKind,
    source: SuggestionSource,
    title: Type.String(),
    count: Type.Integer(),
    dates: Type.Array(Type.String()),
    commands: Type.Array(Type.String()),
    summary: Type.Optional(Type.String()),
    schedule: Type.Optional(Type.String()),
    subjectId: Type.Optional(SubjectId),
    analysis: Type.Optional(Type.String()),
    revision: Type.Optional(Type.String()),
  },
  strict,
);
type Suggestion = Static<typeof SuggestionView>;

type ResolveFn = Awaited<ReturnType<typeof subjectResolver>>;

async function resolveAllNames(
  refs: readonly SubjectRef[],
  resolve: ResolveFn,
): Promise<string[] | undefined> {
  const names: string[] = [];
  for (const ref of refs) {
    const resolved = await resolve(ref);
    if (resolved === undefined) {
      return undefined;
    }
    names.push(resolved.name);
  }
  return names;
}

async function resolveAnalysisCandidate(
  candidate: PatternCandidate,
  resolve: ResolveFn,
  scheduledNames: ReadonlySet<string>,
): Promise<Suggestion | undefined> {
  if (candidate.subjectId === undefined || candidate.revision === undefined) {
    return undefined;
  }
  const resolved = await resolve({ kind: "analysis", id: candidate.subjectId });
  if (resolved === undefined || resolved.revision !== candidate.revision) {
    return undefined;
  }
  if (candidate.kind === "routine" && scheduledNames.has(resolved.name.toLowerCase())) {
    return undefined;
  }
  return {
    patternKey: candidate.patternKey,
    kind: candidate.kind,
    source: "analysis",
    title: resolved.name,
    count: candidate.count,
    dates: [...candidate.dates],
    ...(candidate.schedule === undefined ? {} : { schedule: candidate.schedule }),
    subjectId: candidate.subjectId,
    analysis: resolved.name,
    revision: candidate.revision,
    commands: [...candidate.commands],
  };
}

async function resolveWorkflowCandidate(
  candidate: PatternCandidate,
  resolve: ResolveFn,
): Promise<Suggestion | undefined> {
  const names = await resolveAllNames(candidate.subjects, resolve);
  if (names === undefined) {
    return undefined;
  }
  const title =
    names.length > 0
      ? `${names.join(", ")} (${candidate.commands.join(", ")})`
      : candidate.commands.join(", ");
  return {
    patternKey: candidate.patternKey,
    kind: candidate.kind,
    source: "workflow",
    title,
    count: candidate.count,
    dates: [...candidate.dates],
    ...(candidate.schedule === undefined ? {} : { schedule: candidate.schedule }),
    commands: [...candidate.commands],
  };
}

async function filterDeterministic(
  candidates: readonly PatternCandidate[],
  resolve: ResolveFn,
  dismissed: ReadonlySet<string>,
  scheduledNames: ReadonlySet<string>,
): Promise<Suggestion[]> {
  const suggestions: Suggestion[] = [];
  for (const candidate of candidates) {
    if (dismissed.has(candidate.patternKey)) {
      continue;
    }
    const view =
      candidate.source === "analysis"
        ? await resolveAnalysisCandidate(candidate, resolve, scheduledNames)
        : await resolveWorkflowCandidate(candidate, resolve);
    if (view !== undefined) {
      suggestions.push(view);
    }
  }
  return suggestions;
}

async function clusterSuggestions(
  context: Context,
  unclustered: readonly WorkflowOccurrence[],
  resolve: ResolveFn,
  dismissed: ReadonlySet<string>,
  config: DiscoveryConfig,
): Promise<Suggestion[]> {
  if (!config.aiClustering || unclustered.length < config.minCount) {
    return [];
  }
  const items: ClusterableWorkflow[] = [];
  for (const occ of unclustered) {
    const names = await resolveAllNames(occ.subjects, resolve);
    if (names === undefined) {
      continue;
    }
    items.push({
      rootId: occ.rootId,
      at: occ.at,
      commands: occ.commands,
      labels: names.length > 0 ? names : occ.app === undefined ? [] : [occ.app],
    });
  }
  const clusters = await clusterWorkflows(context, items, config);
  return clusters
    .filter((cluster) => !dismissed.has(cluster.patternKey))
    .map((cluster) => ({
      patternKey: cluster.patternKey,
      kind: cluster.kind,
      source: "ai_cluster" as const,
      title: cluster.title,
      summary: cluster.summary,
      count: cluster.count,
      dates: [...cluster.dates],
      ...(cluster.schedule === undefined ? {} : { schedule: cluster.schedule }),
      commands: [...cluster.commands],
    }));
}

async function loadSuggestions(
  context: Context,
  config: DiscoveryConfig,
  consentedAt: string,
  ids: Awaited<ReturnType<typeof viewerIds>>,
): Promise<Suggestion[]> {
  const readEvents = context.usage?.recentActivity ?? context.usage?.recentRefreshes;
  const [events, stored, routines, resolve] = await Promise.all([
    readEvents?.(ids.email, consentedAt, ids.person) ?? Promise.resolve([]),
    ids.store.suggestions(ids.workspace, ids.person),
    context.routines?.list({ owner: ids.email }) ?? Promise.resolve([]),
    subjectResolver(context),
  ]);
  const { candidates, unclustered } = detectPatterns(events, {
    consentedAt,
    principalId: ids.person,
    timezone: context.timezone,
    now: context.now().toISOString(),
    config,
  });
  const dismissed = new Set(stored.filter((s) => s.dismissedAt !== null).map((s) => s.patternKey));
  const scheduledNames = new Set(
    routines.filter((r) => r.state === "active").map((r) => r.name.toLowerCase()),
  );
  const deterministic = await filterDeterministic(candidates, resolve, dismissed, scheduledNames);
  const clustered = await clusterSuggestions(context, unclustered, resolve, dismissed, config);
  return [...deterministic, ...clustered];
}

export const discoverySuggestions = defineCommand({
  name: "discovery.suggestions",
  description:
    "Privately checks for repeated work after opting in, suggesting skills for ad-hoc repetition and routines when a regular cadence emerges. Rechecks current access and existing routines. Never creates a skill or schedule automatically.",
  input: NOTHING,
  output: Type.Object({ suggestions: Type.Array(SuggestionView) }, strict),
  effects: "read",
  mcp: false,
  role: "viewer",
  run: async (_input, context) => {
    const ids = await viewerIds(context);
    const [consent, clientConfig] = await Promise.all([
      ids.store.consent(ids.workspace, ids.person),
      readClientConfig(context.repoDir),
    ]);
    const config = clientConfig.discoverySettings;
    if (
      !config.enabled ||
      !consent.routineSuggestionsEnabled ||
      consent.routineSuggestionsDecidedAt === null
    ) {
      return { result: { suggestions: [] } };
    }
    return {
      result: {
        suggestions: await loadSuggestions(
          context,
          config,
          consent.routineSuggestionsDecidedAt,
          ids,
        ),
      },
    };
  },
});

export const discoveryDismiss = defineCommand({
  name: "discovery.dismiss",
  description: "Dismisses a private skill or routine suggestion by its pattern key.",
  input: Type.Object({ patternKey: Type.String({ minLength: 1 }) }, strict),
  output: Type.Object({ dismissed: Type.Literal(true) }, strict),
  effects: "write",
  mcp: false,
  role: "viewer",
  run: async ({ patternKey }, context) => {
    const { store, workspace, person } = await viewerIds(context);
    await store.dismiss(workspace, person, patternKey, context.now().toISOString());
    return { result: { dismissed: true as const } };
  },
});
