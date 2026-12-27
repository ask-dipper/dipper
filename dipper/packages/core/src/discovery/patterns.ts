// Pure detection of repeated saved-analysis refreshes on 5 consecutive local Monday mornings
// (#1155). Handles DST cleanly via Intl.DateTimeFormat, deduplicates retries by rootId, and
// excludes drafts, single steps, schedules, renders, incidental calls, and pre-consent events.
import { addDays } from "../dates/calendar.ts";
import type { UsageEvent } from "../usage/events.ts";

/** Five consecutive local Monday mornings (05:00-11:59 local time). */
const REQUIRED_MONDAYS = 5;
const MORNING_START_HOUR = 5;
const MORNING_END_HOUR = 11;

export interface RefreshCandidate {
  readonly subjectId: string;
  readonly revision: string;
  readonly dates: readonly string[];
}

interface LocalParts {
  readonly day: string;
  readonly weekday: string;
  readonly hour: number;
}

function localPartsOf(iso: string, timezone: string): LocalParts {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    weekday: "short",
    hour: "2-digit",
    hour12: false,
  }).formatToParts(new Date(iso));
  const get = (type: string): string => parts.find((p) => p.type === type)?.value ?? "";
  const rawHour = Number(get("hour"));
  return {
    day: `${get("year")}-${get("month")}-${get("day")}`,
    weekday: get("weekday"),
    hour: rawHour === 24 ? 0 : rawHour,
  };
}

function isEligibleEvent(event: UsageEvent, consentedAt: string): boolean {
  return (
    event.ok &&
    event.command === "analysis.run" &&
    event.surface !== "schedule" &&
    event.at >= consentedAt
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

/** Whether a usage event qualifies as an explicit human whole published analysis refresh. */
function qualifies(
  event: UsageEvent,
  consentedAt: string,
  principalId: string,
): { readonly subjectId: string; readonly revision: string; readonly rootId: string } | undefined {
  const { activity } = event;
  if (
    !isEligibleEvent(event, consentedAt) ||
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

/** Finds the newest run of REQUIRED_MONDAYS consecutive Monday YYYY-MM-DD dates (7 days apart). */
function consecutiveMondays(days: readonly string[]): string[] | undefined {
  const unique = [...new Set(days)].toSorted();
  if (unique.length < REQUIRED_MONDAYS) {
    return undefined;
  }
  let run: string[] = [];
  let best: string[] | undefined;
  for (const day of unique) {
    const prev = run.at(-1);
    run = prev !== undefined && addDays(prev, 7) === day ? [...run, day] : [day];
    if (run.length >= REQUIRED_MONDAYS) {
      best = run.slice(-REQUIRED_MONDAYS);
    }
  }
  return best;
}

function deduplicateByRoot(
  events: readonly UsageEvent[],
  consentedAt: string,
  principalId: string,
) {
  const byRoot = new Map<
    string,
    { readonly subjectId: string; readonly revision: string; readonly at: string }
  >();
  for (const event of events) {
    const match = qualifies(event, consentedAt, principalId);
    if (match === undefined) {
      continue;
    }
    const key = `${match.subjectId}:${match.revision}:${match.rootId}`;
    const prev = byRoot.get(key);
    if (prev === undefined || event.at < prev.at) {
      byRoot.set(key, { subjectId: match.subjectId, revision: match.revision, at: event.at });
    }
  }
  return [...byRoot.values()];
}

function isMondayMorning(local: LocalParts): boolean {
  return (
    local.weekday === "Mon" && local.hour >= MORNING_START_HOUR && local.hour <= MORNING_END_HOUR
  );
}

/**
 * Detects saved analyses refreshed by the person on 5 consecutive local Monday mornings after
 * consent, deduplicating retries by rootId and re-evaluating across material definition changes
 * (distinct revision hashes).
 */
export function detectMondayRefreshes(
  events: readonly UsageEvent[],
  {
    consentedAt,
    principalId,
    timezone,
  }: {
    readonly consentedAt: string;
    readonly principalId: string;
    readonly timezone: string;
  },
): RefreshCandidate[] {
  const bySubjectRevision = new Map<
    string,
    { subjectId: string; revision: string; days: string[] }
  >();
  for (const entry of deduplicateByRoot(events, consentedAt, principalId)) {
    const local = localPartsOf(entry.at, timezone);
    if (!isMondayMorning(local)) {
      continue;
    }
    const key = `${entry.subjectId}:${entry.revision}`;
    const group = bySubjectRevision.get(key) ?? {
      subjectId: entry.subjectId,
      revision: entry.revision,
      days: [],
    };
    group.days.push(local.day);
    bySubjectRevision.set(key, group);
  }
  const found: RefreshCandidate[] = [];
  for (const group of bySubjectRevision.values()) {
    const dates = consecutiveMondays(group.days);
    if (dates !== undefined) {
      found.push({ subjectId: group.subjectId, revision: group.revision, dates });
    }
  }
  return found;
}
