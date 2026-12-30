// Finds a person's repeated work, and shows what was found as they may see it now: only while they
// agree to it, can read everything it names, and don't have it running already
// (concept/business-context.md#repeated-work).
import { personKey } from "../access/person.ts";
import { workspaceActor } from "../access/subjects.ts";
import { clusterWorkflows, type ClusterableWorkflow } from "../ai-calls/discovery-cluster.ts";
import { readClientConfig } from "../client-config/file.ts";
import type { Context } from "../command.ts";
import { addDays, todayIn } from "../dates/calendar.ts";
import {
  detectPatterns,
  fingerprintOf,
  type PatternCandidate,
  type WorkflowOccurrence,
} from "../discovery/patterns.ts";
import type { DiscoveryConfig } from "../discovery/settings.ts";
import {
  isPattern,
  type ConsentState,
  type DiscoveryStore,
  type Offer,
  type PatternOffer,
  type PatternProposal,
  type StoredSuggestion,
  type Suggestion,
} from "../discovery/store.ts";
import { required } from "../errors.ts";
import { suggestionThread } from "./suggestion.ts";
import type { MemorySnapshot } from "../memory/store.ts";
import type { SubjectRef } from "../repo/subject.ts";
import { subjectResolver, type SubjectResolver } from "../apps/subject-directory.ts";

/** Everything that decides what the person may be shown, read once for one call. */
export interface Looking {
  readonly store: DiscoveryStore;
  readonly workspace: string;
  readonly person: string;
  readonly email: string;
  readonly config: DiscoveryConfig;
  /** When they agreed to have their work looked at. Undefined while suggestions are off. */
  readonly agreedAt: string | undefined;
  /** Whether they agreed to have what they write compared for lasting choices. */
  readonly messages: boolean;
  readonly memory: MemorySnapshot | undefined;
  /** The person's own private chats, read only where a suggested preference came from some. */
  readonly chats: ReadonlySet<string>;
  readonly rows: readonly StoredSuggestion[];
  readonly scheduled: ReadonlySet<string>;
  readonly resolve: SubjectResolver;
  readonly today: string;
}

function agreed(consent: ConsentState, { enabled }: DiscoveryConfig): string | undefined {
  return enabled && consent.routineSuggestionsEnabled
    ? (consent.routineSuggestionsDecidedAt ?? undefined)
    : undefined;
}

/** A chat that was deleted, or that someone else is in now, no longer counts as private evidence. */
async function privateChats(
  { conversations }: Context,
  email: string,
  rows: readonly StoredSuggestion[],
): Promise<Set<string>> {
  const needed = rows.some(({ proposal }) => proposal?.source === "choice");
  const chats = needed ? ((await conversations?.list(email)) ?? []) : [];
  return new Set(
    chats.flatMap(({ id, owner, shared }) => (owner === undefined && shared !== true ? [id] : [])),
  );
}

export async function looking(context: Context): Promise<Looking> {
  const store = required(context.discovery, "Discovery store is not available.");
  const actor = await workspaceActor(context, "using discovery");
  const { workspace, person, email } = actor;
  const [consent, messages, client, rows, routines, resolve, memory] = await Promise.all([
    store.consent(workspace, person),
    store.messageConsent(workspace, person),
    readClientConfig(context.repoDir),
    store.suggestions(workspace, person),
    context.routines?.list({ owner: email }) ?? [],
    subjectResolver(context),
    context.memory?.list(workspace, person),
  ]);
  const config = client.discoverySettings;
  return {
    ...{ store, ...actor, config, rows, resolve },
    agreedAt: agreed(consent, config),
    messages: messages !== null && agreed(consent, config) !== undefined,
    chats: await privateChats(context, email, rows),
    memory: consent.memoryEnabled ? memory : undefined,
    scheduled: new Set(
      routines.filter(({ state }) => state === "active").map(({ name }) => name.toLowerCase()),
    ),
    today: todayIn(context.timezone, context.now()),
  };
}

type Resolved = NonNullable<Awaited<ReturnType<SubjectResolver>>>;

/** Each subject as it is now, or undefined when the person can't read one of them. */
async function readable(
  refs: readonly SubjectRef[],
  resolve: SubjectResolver,
): Promise<Resolved[] | undefined> {
  const found = await Promise.all(refs.map(async (ref) => resolve(ref)));
  const visible = found.filter((each) => each !== undefined);
  return visible.length === refs.length ? visible : undefined;
}

/** The notebook an analysis is about, while it is still at the revision that was run. */
function notebookOf({ source, revision }: PatternProposal, [found]: readonly Resolved[]) {
  return source === "analysis" && found?.revision === revision ? found : undefined;
}

/** The offer in words the person may read now, or undefined where they may not. */
async function viewOf(
  { patternKey, kind, dates, proposal }: PatternOffer,
  { resolve }: Looking,
): Promise<Suggestion | undefined> {
  const { source, count, commands, subjects, title } = proposal;
  const found = await readable(subjects, resolve);
  if (found === undefined) {
    return undefined;
  }
  const notebook = notebookOf(proposal, found);
  if (source === "analysis" && notebook === undefined) {
    return undefined;
  }
  const names = found.map(({ name }) => name);
  return {
    ...{ patternKey, kind, source, count, dates: [...dates], commands: [...commands] },
    title: title ?? (names.length > 0 ? names : commands).join(", "),
    ...optional(proposal),
    ...(notebook && { subjectId: notebook.id, analysis: notebook.name }),
  };
}

/** The parts of a proposal only some have, left out where they are missing. */
const optional = ({ summary, schedule, revision }: PatternProposal) => ({
  ...(summary === undefined ? {} : { summary }),
  ...(schedule === undefined ? {} : { schedule }),
  ...(revision === undefined ? {} : { revision }),
});

const isScheduled = ({ kind, analysis }: Suggestion, { scheduled }: Looking): boolean =>
  kind === "routine" && analysis !== undefined && scheduled.has(analysis.toLowerCase());

function offerOf(
  { patternKey, kind, dates, ...proposal }: PatternCandidate,
  detectedAt: string,
): PatternOffer {
  const { source, count, schedule, revision, commands, subjects } = proposal;
  return {
    ...{ patternKey, kind, dates: [...dates], detectedAt },
    proposal: {
      ...{ source, count, commands: [...commands], subjects: [...subjects] },
      ...(schedule === undefined ? {} : { schedule }),
      ...(revision === undefined ? {} : { revision }),
    },
  };
}

async function groupedByAi(
  context: Context,
  rest: readonly WorkflowOccurrence[],
  { config, resolve, rows }: Looking,
): Promise<PatternOffer[]> {
  if (!config.aiClustering || rest.length < config.minCount) {
    return [];
  }
  const items: ClusterableWorkflow[] = [];
  for (const each of rest) {
    const found = await readable(each.subjects, resolve);
    if (found !== undefined) {
      const { at, commands, subjects } = each;
      const labels = found.map(({ name }) => name);
      items.push({ at, commands, subjects, labels, print: fingerprintOf(each) });
    }
  }
  const known = rows.map(({ patternKey }) => patternKey);
  const clusters = await clusterWorkflows(context, items, { config, known });
  return clusters.map(({ patternKey, kind, dates, commands, subjects, schedule, ...words }) => ({
    ...{ patternKey, kind, dates: [...dates], detectedAt: context.now().toISOString() },
    proposal: {
      ...{ source: words.source, count: words.count, title: words.title, summary: words.summary },
      ...{ commands: [...commands], subjects: [...subjects] },
      ...(schedule === undefined ? {} : { schedule }),
    },
  }));
}

export interface Found {
  readonly offer: PatternOffer;
  readonly view: Suggestion;
}

interface Look {
  /** Leaves out requests with a step after this, which may still be going. */
  readonly settledBefore?: string;
  /** Whether the AI may group what only looks alike, where an admin allows it. */
  readonly grouping?: boolean;
}

async function offersIn(
  context: Context,
  at: Looking & { readonly agreedAt: string },
  { settledBefore, grouping = true }: Look,
): Promise<PatternOffer[]> {
  const { agreedAt, config, email, person } = at;
  const readEvents = context.usage?.recentActivity ?? context.usage?.recentRefreshes;
  const now = context.now().toISOString();
  const { candidates, unclustered } = detectPatterns(
    (await readEvents?.(email, agreedAt, person)) ?? [],
    {
      ...{ consentedAt: agreedAt, principalId: person, timezone: context.timezone },
      ...{ now, config, settledBefore },
    },
  );
  const grouped = grouping ? await groupedByAi(context, unclustered, at) : [];
  return [...candidates.map((each) => offerOf(each, now)), ...grouped];
}

/** What the person repeats and may be offered now, leaving out what they declined. */
export async function findRepeated(
  context: Context,
  at: Looking,
  look: Look = {},
): Promise<Found[]> {
  const { agreedAt, rows } = at;
  if (agreedAt === undefined) {
    return [];
  }
  const seen = new Set(
    rows.filter(({ dismissedAt }) => dismissedAt !== null).map(({ patternKey }) => patternKey),
  );
  const found: Found[] = [];
  for (const offer of await offersIn(context, { ...at, agreedAt }, look)) {
    const view = seen.has(offer.patternKey) ? undefined : await viewOf(offer, at);
    if (view !== undefined && !isScheduled(view, at)) {
      seen.add(offer.patternKey);
      found.push({ offer, view });
    }
  }
  return found;
}

/** What discovery.suggestions answers, with those already taken marked. */
export async function findSuggestions(context: Context): Promise<Suggestion[]> {
  const at = await looking(context);
  const taken = new Set(
    at.rows.filter(({ takenAt }) => takenAt !== null).map(({ patternKey }) => patternKey),
  );
  const suggestions = new Map<string, Suggestion>();
  for (const { view } of await findRepeated(context, at)) {
    suggestions.set(view.patternKey, taken.has(view.patternKey) ? { ...view, taken: true } : view);
  }
  // The person may be following up on an Inbox item. What they saw still counts even if
  // the earliest of its runs just fell outside the window for detecting a new pattern.
  for (const row of at.rows) {
    if (row.proposal === null || row.proposal.source === "choice") {
      continue;
    }
    const current = await standingOf(row, at);
    if ("pattern" in current) {
      const pattern = current.pattern;
      suggestions.set(
        row.patternKey,
        current.state === "taken" ? { ...pattern, taken: true } : pattern,
      );
    } else {
      suggestions.delete(row.patternKey);
    }
  }
  return [...suggestions.values()];
}

/** How a kept suggestion stands for the person now. */
export type Standing =
  | { readonly state: "open" | "taken"; readonly pattern: Suggestion }
  | { readonly state: "open" | "taken"; readonly preference: PreferenceView }
  | { readonly state: "declined" | "gone" };

interface PreferenceView {
  readonly category: string;
  readonly value: string;
  readonly count: number;
  readonly dates: readonly string[];
}

const GONE = { state: "gone" } as const;

function preferenceStanding(
  { dates, takenAt }: StoredSuggestion,
  proposal: Offer["proposal"],
  at: Looking,
): Standing {
  if (proposal.source !== "choice" || !at.messages || at.memory === undefined) {
    return GONE;
  }
  const { category, value, count, conversations } = proposal;
  if (!conversations.every((id) => at.chats.has(id))) {
    return GONE;
  }
  if (at.memory.blockedCategories.some((blocked) => blocked.category === category)) {
    return GONE;
  }
  const preference = { category, value, count, dates };
  if (takenAt !== null) {
    return { state: "taken", preference };
  }
  // What they told Dipper since, outright, stands over a guess.
  return at.memory.preferences.some((known) => known.category === category)
    ? GONE
    : { state: "open", preference };
}

/** Whether the evidence is recent enough to act on: its last day is still in the window. */
function isFresh({ dates }: StoredSuggestion, { config, today }: Looking): boolean {
  const last = dates.toSorted().at(-1);
  return last !== undefined && last >= addDays(today, -config.windowDays);
}

async function patternStanding(
  offer: PatternOffer,
  taken: boolean,
  at: Looking,
): Promise<Standing> {
  const pattern = at.agreedAt === undefined ? undefined : await viewOf(offer, at);
  if (pattern === undefined) {
    return GONE;
  }
  if (taken) {
    return { state: "taken", pattern };
  }
  const offered = at.config.kinds.includes(offer.kind) && !isScheduled(pattern, at);
  return offered ? { state: "open", pattern } : GONE;
}

/** Checks the consent, the access and the freshness of a kept suggestion again. */
export async function standingOf(row: StoredSuggestion, at: Looking): Promise<Standing> {
  const { proposal, takenAt, dismissedAt, patternKey, kind, dates, detectedAt } = row;
  if (dismissedAt !== null) {
    return { state: "declined" };
  }
  if (proposal === null || (takenAt === null && !isFresh(row, at))) {
    return GONE;
  }
  const offer: Offer = { patternKey, kind, dates, detectedAt, proposal };
  return isPattern(offer)
    ? patternStanding(offer, takenAt !== null, at)
    : preferenceStanding(row, proposal, at);
}

/** Whether the person can still take up a suggestion they were shown on a page. */
export async function answerable(context: Context, patternKey: string): Promise<boolean> {
  const at = await looking(context);
  const row = at.rows.find((each) => each.patternKey === patternKey);
  if (row !== undefined && row.proposal !== null) {
    const { state } = await standingOf(row, at);
    return state === "open" || state === "taken";
  }
  // One not kept yet was found as the page loaded. The AI groups differently each time it is
  // asked, so its groups can't be found again, and only the person's yes is checked.
  return patternKey.startsWith("cluster:")
    ? at.agreedAt !== undefined
    : (await findRepeated(context, at, { grouping: false })).some(
        ({ offer }) => offer.patternKey === patternKey,
      );
}

/** Erases every copy of a preference Dipper suggested, once the person has it forget the category. */
export async function forgetSuggested(
  context: Context,
  { workspace, person, email }: Pick<Looking, "workspace" | "person" | "email">,
  category: string,
): Promise<void> {
  const rows = (await context.discovery?.suggestions(workspace, person)) ?? [];
  const keys = rows.flatMap(({ patternKey, proposal }) =>
    proposal?.source === "choice" && proposal.category === category ? [patternKey] : [],
  );
  if (keys.length > 0) {
    await context.discovery?.withdraw(workspace, person, keys);
    await context.inbox?.withdraw(
      personKey(email),
      keys.map((key) => suggestionThread(person, key)),
    );
  }
}
