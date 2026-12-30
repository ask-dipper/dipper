// Repetition-first, wholly configurable pattern detection over post-consent usage events.
// Detects repeated published notebook refreshes and repeated command+subject workflow fingerprints,
// deduplicating retries by rootId, excluding schedules/drafts/steps, and inferring cadence from data.
import { createHash } from "node:crypto";
import type { SubjectRef } from "../repo/subject.ts";
import type { UsageEvent } from "../usage/events.ts";
import { classifyPattern, inferCadence, localPartsOf } from "./cadence.ts";
import type { DiscoveryConfig, SuggestionKind } from "./settings.ts";

export interface DetectOptions {
  readonly consentedAt: string;
  readonly principalId: string;
  readonly timezone: string;
  readonly now: string;
  readonly config: DiscoveryConfig;
  /** Leaves out work with a step after this instant, which may still be going. */
  readonly settledBefore?: string | undefined;
}

export interface PatternCandidate {
  readonly patternKey: string;
  readonly kind: SuggestionKind;
  readonly source: "analysis" | "workflow";
  readonly count: number;
  readonly dates: readonly string[];
  readonly schedule?: string;
  readonly subjectId?: string;
  readonly revision?: string;
  readonly commands: readonly string[];
  readonly subjects: readonly SubjectRef[];
}

/** One deduplicated root workflow occurrence (for deterministic grouping or optional AI clustering). */
export interface WorkflowOccurrence {
  readonly rootId: string;
  readonly at: string;
  readonly commands: readonly string[];
  readonly subjects: readonly SubjectRef[];
  readonly app?: string;
}

/** How long after its last step a request counts as finished. An agent's turn has many. */
const SETTLE_MS = 10 * 60_000;

/** The instant a request's last step must be before, for it to count as finished at `now`. */
export const settledBefore = (now: Date): string =>
  new Date(now.getTime() - SETTLE_MS).toISOString();

export interface DetectionResult {
  readonly candidates: readonly PatternCandidate[];
  readonly unclustered: readonly WorkflowOccurrence[];
}

const IGNORED_COMMANDS = new Set([
  "app.get",
  "hub.get",
  "home.get",
  "person.list",
  "access.get",
  "subject.resolve",
  "context.always",
  "settings.list",
]);

function isIgnoredCommand(command: string): boolean {
  return (
    IGNORED_COMMANDS.has(command) ||
    command.startsWith("discovery.") ||
    command.startsWith("inbox.") ||
    command.startsWith("memory.") ||
    command.startsWith("conversation.")
  );
}

function effectiveSinceOf(consentedAt: string, now: string, windowDays: number): string {
  const windowStart = new Date(Date.parse(now) - windowDays * 86_400_000).toISOString();
  return consentedAt > windowStart ? consentedAt : windowStart;
}

function isEligibleAnalysisEvent(event: UsageEvent, since: string): boolean {
  return (
    event.ok &&
    event.command === "analysis.run" &&
    event.surface !== "schedule" &&
    event.at >= since
  );
}

function isHumanPublishedRun(
  activity: NonNullable<UsageEvent["activity"]>,
  principalId: string,
): boolean {
  return (
    activity.principalId === principalId &&
    activity.trigger === "human" &&
    activity.executor === "caller" &&
    activity.parentId === undefined &&
    activity.variant === "published"
  );
}

function isHumanPublishedAnalysis(
  event: UsageEvent,
  since: string,
  principalId: string,
): { readonly subjectId: string; readonly revision: string; readonly rootId: string } | undefined {
  const { activity } = event;
  if (
    !isEligibleAnalysisEvent(event, since) ||
    activity === undefined ||
    !isHumanPublishedRun(activity, principalId) ||
    activity.subject?.kind !== "analysis" ||
    activity.revision === undefined
  ) {
    return undefined;
  }
  return {
    subjectId: activity.subject.id,
    revision: activity.revision,
    rootId: activity.rootId,
  };
}

function deduplicateAnalysisRuns(
  events: readonly UsageEvent[],
  since: string,
  principalId: string,
): {
  readonly entries: readonly { subjectId: string; revision: string; at: string }[];
  readonly matchedRoots: ReadonlySet<string>;
} {
  const byRoot = new Map<string, { subjectId: string; revision: string; at: string }>();
  const matchedRoots = new Set<string>();
  for (const event of events) {
    const match = isHumanPublishedAnalysis(event, since, principalId);
    if (match === undefined) {
      continue;
    }
    matchedRoots.add(match.rootId);
    const key = `${match.subjectId}:${match.revision}:${match.rootId}`;
    const prev = byRoot.get(key);
    if (prev === undefined || event.at < prev.at) {
      byRoot.set(key, { subjectId: match.subjectId, revision: match.revision, at: event.at });
    }
  }
  return { entries: [...byRoot.values()], matchedRoots };
}

function detectAnalysisPatterns(
  events: readonly UsageEvent[],
  since: string,
  opts: DetectOptions,
): { readonly candidates: PatternCandidate[]; readonly matchedRoots: ReadonlySet<string> } {
  const { entries, matchedRoots } = deduplicateAnalysisRuns(events, since, opts.principalId);
  const grouped = new Map<string, { subjectId: string; revision: string; instants: string[] }>();
  for (const entry of entries) {
    const key = `${entry.subjectId}:${entry.revision}`;
    const group = grouped.get(key) ?? {
      subjectId: entry.subjectId,
      revision: entry.revision,
      instants: [],
    };
    group.instants.push(entry.at);
    grouped.set(key, group);
  }
  const candidates: PatternCandidate[] = [];
  for (const group of grouped.values()) {
    if (group.instants.length < opts.config.minCount) {
      continue;
    }
    const cadence = inferCadence(group.instants, opts.timezone, opts.config);
    const classified = classifyPattern(cadence, opts.config);
    if (classified === undefined) {
      continue;
    }
    const dates = [
      ...new Set(group.instants.map((iso) => localPartsOf(iso, opts.timezone).day)),
    ].toSorted();
    candidates.push({
      patternKey: `analysis:${group.subjectId}:${group.revision}`,
      kind: classified.kind,
      source: "analysis",
      count: group.instants.length,
      dates,
      ...(classified.schedule === undefined ? {} : { schedule: classified.schedule }),
      subjectId: group.subjectId,
      revision: group.revision,
      commands: ["analysis.run"],
      subjects: [{ kind: "analysis", id: group.subjectId }],
    });
  }
  return { candidates, matchedRoots };
}

function isEligibleWorkflowEvent(event: UsageEvent, since: string, principalId: string): boolean {
  const { activity } = event;
  return (
    event.ok &&
    event.surface !== "schedule" &&
    event.at >= since &&
    !isIgnoredCommand(event.command) &&
    activity !== undefined &&
    activity.principalId === principalId &&
    activity.trigger === "human" &&
    activity.variant !== "draft" &&
    activity.variant !== "draftStep"
  );
}

function collectWorkflowOccurrences(
  events: readonly UsageEvent[],
  since: string,
  principalId: string,
  excludedRoots: ReadonlySet<string>,
): WorkflowOccurrence[] {
  const byRoot = new Map<
    string,
    { at: string; commands: Set<string>; subjects: Map<string, SubjectRef>; app?: string }
  >();
  for (const event of events) {
    if (!isEligibleWorkflowEvent(event, since, principalId) || event.activity === undefined) {
      continue;
    }
    const { rootId, subject } = event.activity;
    if (excludedRoots.has(rootId)) {
      continue;
    }
    const group = byRoot.get(rootId) ?? {
      at: event.at,
      commands: new Set<string>(),
      subjects: new Map<string, SubjectRef>(),
      ...(event.app === null ? {} : { app: event.app }),
    };
    if (event.at < group.at) {
      group.at = event.at;
    }
    group.commands.add(event.command);
    if (subject !== undefined) {
      group.subjects.set(`${subject.kind}:${subject.id}`, subject);
    }
    byRoot.set(rootId, group);
  }
  return [...byRoot.entries()].map(([rootId, group]) => ({
    rootId,
    at: group.at,
    commands: [...group.commands].toSorted(),
    subjects: [...group.subjects.entries()]
      .toSorted(([a], [b]) => a.localeCompare(b))
      .map(([, ref]) => ref),
    ...(group.app === undefined ? {} : { app: group.app }),
  }));
}

/** What makes two requests the same work: the commands, and what they were about. */
export function fingerprintOf(occurrence: WorkflowOccurrence): string {
  const parts = [
    ...occurrence.commands,
    "|",
    ...occurrence.subjects.map((s) => `${s.kind}:${s.id}`),
    ...(occurrence.subjects.length === 0 && occurrence.app !== undefined
      ? [`app:${occurrence.app}`]
      : []),
  ];
  return createHash("sha256").update(parts.join(",")).digest("hex").slice(0, 16);
}

function detectWorkflowPatterns(
  occurrences: readonly WorkflowOccurrence[],
  opts: DetectOptions,
): { readonly candidates: PatternCandidate[]; readonly unclustered: WorkflowOccurrence[] } {
  const grouped = new Map<string, WorkflowOccurrence[]>();
  for (const occ of occurrences) {
    const hash = fingerprintOf(occ);
    const list = grouped.get(hash) ?? [];
    list.push(occ);
    grouped.set(hash, list);
  }
  const candidates: PatternCandidate[] = [];
  const unclustered: WorkflowOccurrence[] = [];
  for (const [hash, group] of grouped.entries()) {
    if (group.length < opts.config.minCount) {
      unclustered.push(...group);
      continue;
    }
    const instants = group.map((item) => item.at);
    const cadence = inferCadence(instants, opts.timezone, opts.config);
    const classified = classifyPattern(cadence, opts.config);
    if (classified === undefined) {
      unclustered.push(...group);
      continue;
    }
    const first = group[0];
    if (first === undefined) {
      continue;
    }
    const dates = [
      ...new Set(instants.map((iso) => localPartsOf(iso, opts.timezone).day)),
    ].toSorted();
    candidates.push({
      patternKey: `workflow:${hash}`,
      kind: classified.kind,
      source: "workflow",
      count: group.length,
      dates,
      ...(classified.schedule === undefined ? {} : { schedule: classified.schedule }),
      commands: first.commands,
      subjects: first.subjects,
    });
  }
  return { candidates, unclustered };
}

function unfinishedRoots(events: readonly UsageEvent[], before: string | undefined): Set<string> {
  return new Set(
    before === undefined
      ? []
      : events.flatMap(({ at, activity }) =>
          activity !== undefined && at >= before ? [activity.rootId] : [],
        ),
  );
}

/** A delegated request and an old chat without a privacy marker are not personal evidence. */
function personal({ activity, person, surface }: UsageEvent): boolean {
  if (activity?.initiator !== person) {
    return false;
  }
  return activity.privateChat === true || (surface === "web" && activity.executor === "caller");
}

/** Whether the person did anything a pattern could be made of, so a look is worth making. */
export const hasEligibleWork = (events: readonly UsageEvent[], principalId: string): boolean =>
  events.some(
    (event) =>
      personal(event) &&
      (isEligibleWorkflowEvent(event, "", principalId) ||
        isHumanPublishedAnalysis(event, "", principalId) !== undefined),
  );

/**
 * Detects repeated work (published notebook refreshes and command+subject workflows) inside the
 * configured rolling window after consent, classifying ad-hoc repetition as skills and regular
 * cadences as routines. Returns unclustered occurrences for optional AI clustering.
 */
export function detectPatterns(
  recorded: readonly UsageEvent[],
  opts: DetectOptions,
): DetectionResult {
  if (!opts.config.enabled) {
    return { candidates: [], unclustered: [] };
  }
  const unfinished = unfinishedRoots(recorded, opts.settledBefore);
  const events = recorded.filter(
    (event) => personal(event) && !unfinished.has(event.activity?.rootId ?? ""),
  );
  const since = effectiveSinceOf(opts.consentedAt, opts.now, opts.config.windowDays);
  const analysis = detectAnalysisPatterns(events, since, opts);
  const occurrences = collectWorkflowOccurrences(
    events,
    since,
    opts.principalId,
    analysis.matchedRoots,
  );
  const workflows = detectWorkflowPatterns(occurrences, opts);
  return {
    candidates: [...analysis.candidates, ...workflows.candidates],
    unclustered: workflows.unclustered,
  };
}
