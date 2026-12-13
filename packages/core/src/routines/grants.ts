// Routine-scoped permission grantability and target-key extraction (concept/routines.md).
// Exhaustively classifies every command that asks first (plus web.read) so destructive,
// access-changing, external, and routine-modifying commands can never become auto-allowable. A call
// that can change who sees something, as changesWhoSees in auto-allow.ts says, is never granted.
import { changesWhoSees } from "../auto-allow.ts";
import type { RoutineGrant } from "./schema.ts";

/** The concrete resource target derived from an eligible command call. */
export interface RoutineGrantTarget {
  readonly target: string;
  readonly label: string;
}

type DeriveTarget = (input: unknown) => RoutineGrantTarget | undefined;
type MatchTarget = (grantedTarget: string, input: unknown) => boolean;

/** How a command behaves for standing routine permissions: never, or scoped to one target. */
export type RoutineGrantPolicy =
  | { readonly allow: "never" }
  | {
      readonly allow: "target";
      readonly derive: DeriveTarget;
      readonly match?: MatchTarget;
    };

const NEVER: RoutineGrantPolicy = { allow: "never" };

const ENCODED_TRAVERSAL = /%2e|%2f|%5c/i;

function recordOf(input: unknown): Record<string, unknown> | undefined {
  if (typeof input !== "object" || input === null || Array.isArray(input)) {
    return undefined;
  }
  return Object.fromEntries(Object.entries(input));
}

function nonEmpty(record: Record<string, unknown>, key: string): string | undefined {
  const value = record[key];
  return typeof value === "string" && value !== "" ? value : undefined;
}

function beforeHash(raw: string): string {
  const hashIndex = raw.indexOf("#");
  return hashIndex === -1 ? raw : raw.slice(0, hashIndex);
}

function hasAllowedOriginAndPath(parsed: URL): boolean {
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return false;
  }
  if (parsed.host === "" || parsed.username !== "" || parsed.password !== "") {
    return false;
  }
  return parsed.search === "" && !ENCODED_TRAVERSAL.test(parsed.pathname);
}

function parsedWebUrl(raw: string): URL | undefined {
  const head = beforeHash(raw);
  if (raw === "" || head.includes("?") || ENCODED_TRAVERSAL.test(head)) {
    return undefined;
  }
  const parsed = URL.parse(raw);
  return parsed !== null && hasAllowedOriginAndPath(parsed) ? parsed : undefined;
}

function normalizedPath(pathname: string): string {
  const trimmed = pathname.replace(/\/+$/, "");
  return trimmed === "" ? "/" : trimmed;
}

function webReadTarget(input: unknown): RoutineGrantTarget | undefined {
  const record = recordOf(input);
  const raw = record === undefined ? undefined : nonEmpty(record, "url");
  const parsed = raw === undefined ? undefined : parsedWebUrl(raw);
  if (parsed === undefined) {
    return undefined;
  }
  const origin = parsed.origin.toLowerCase();
  const host = parsed.host.toLowerCase();
  const path = normalizedPath(parsed.pathname);
  return path === "/"
    ? { target: `${origin}/`, label: `Read pages on ${host}` }
    : { target: `${origin}${path}`, label: `Read ${host}${path}` };
}

function webReadMatches(grantedTarget: string, input: unknown): boolean {
  if (parsedWebUrl(grantedTarget) === undefined) {
    return false;
  }
  const derived = webReadTarget(input);
  if (derived === undefined) {
    return false;
  }
  if (grantedTarget.endsWith("/")) {
    return derived.target === grantedTarget || derived.target.startsWith(grantedTarget);
  }
  return derived.target === grantedTarget || derived.target.startsWith(`${grantedTarget}/`);
}

function appSetTarget(input: unknown): RoutineGrantTarget | undefined {
  const record = recordOf(input);
  if (record === undefined) {
    return undefined;
  }
  if (record["archived"] !== undefined) {
    return undefined;
  }
  const app = nonEmpty(record, "app");
  return app === undefined
    ? undefined
    : { target: `app:${app}`, label: `Update settings for app ${app}` };
}

function draftPublishTarget(input: unknown): RoutineGrantTarget | undefined {
  const record = recordOf(input);
  if (record === undefined) {
    return undefined;
  }
  const kind = nonEmpty(record, "kind");
  const name = nonEmpty(record, "name");
  if (kind === undefined || name === undefined) {
    return undefined;
  }
  return { target: `${kind}:${name}`, label: `Publish ${kind} ${name}` };
}

function singlePolicy(key: string, prefix: string, labelPrefix: string): RoutineGrantPolicy {
  return {
    allow: "target",
    derive: (input) => {
      const record = recordOf(input);
      const value = record === undefined ? undefined : nonEmpty(record, key);
      return value === undefined
        ? undefined
        : { target: `${prefix}${value}`, label: `${labelPrefix} ${value}` };
    },
  };
}

function constantPolicy(label: string): RoutineGrantPolicy {
  return {
    allow: "target",
    derive: (input) => (recordOf(input) === undefined ? undefined : { target: "*", label }),
  };
}

function pinAddTarget(input: unknown): RoutineGrantTarget | undefined {
  const record = recordOf(input);
  if (record === undefined) {
    return undefined;
  }
  const app = nonEmpty(record, "app");
  if (app !== undefined) {
    return { target: `app:${app}`, label: `Pin app ${app}` };
  }
  const hub = nonEmpty(record, "hub");
  return hub === undefined ? undefined : { target: `hub:${hub}`, label: `Pin hub ${hub}` };
}

function joinAddTarget(input: unknown): RoutineGrantTarget | undefined {
  const record = recordOf(input);
  if (record === undefined) {
    return undefined;
  }
  const cube = nonEmpty(record, "cube");
  const to = nonEmpty(record, "to");
  return cube === undefined || to === undefined
    ? undefined
    : { target: `cube:${cube}->${to}`, label: `Add join from ${cube} to ${to}` };
}

function loadSchedulePolicy(
  makeLabel: (load: string, schedule: string) => string,
): RoutineGrantPolicy {
  return {
    allow: "target",
    derive: (input) => {
      const record = recordOf(input);
      if (record === undefined) {
        return undefined;
      }
      const load = nonEmpty(record, "load");
      const schedule = nonEmpty(record, "schedule");
      return load === undefined || schedule === undefined
        ? undefined
        : { target: `load:${load}:${schedule}`, label: makeLabel(load, schedule) };
    },
  };
}

function sourceConnection(record: Record<string, unknown>): string | null | undefined {
  if (record["connection"] === undefined) {
    return null;
  }
  return nonEmpty(record, "connection");
}

function sourcePolicy(labelPrefix: string): RoutineGrantPolicy {
  return {
    allow: "target",
    derive: (input) => {
      const record = recordOf(input);
      if (record === undefined) {
        return undefined;
      }
      const source = nonEmpty(record, "source");
      const connection = sourceConnection(record);
      if (source === undefined || connection === undefined) {
        return undefined;
      }
      return connection === null
        ? { target: `source:${source}`, label: `${labelPrefix} ${source}` }
        : {
            target: `source:${source}:${connection}`,
            label: `${labelPrefix} ${source} (${connection})`,
          };
    },
  };
}

function sourceTableAddTarget(input: unknown): RoutineGrantTarget | undefined {
  const record = recordOf(input);
  if (record === undefined) {
    return undefined;
  }
  const source = nonEmpty(record, "source");
  const table = nonEmpty(record, "table");
  const connection = sourceConnection(record);
  if (source === undefined || table === undefined || connection === undefined) {
    return undefined;
  }
  return connection === null
    ? { target: `source:${source}:${table}`, label: `Add table ${table} to ${source}` }
    : {
        target: `source:${source}:${connection}:${table}`,
        label: `Add table ${table} to ${source} (${connection})`,
      };
}

/**
 * Exhaustive grantability classification for web.read and every command whose asksFirst check can
 * return true. Enforced against the full registry by grants.test.ts.
 */
export const ROUTINE_GRANT_POLICY: Readonly<Record<string, RoutineGrantPolicy>> = {
  "web.read": { allow: "target", derive: webReadTarget, match: webReadMatches },
  "app.add_answer": NEVER,
  "draft.publish": { allow: "target", derive: draftPublishTarget },
  "draft.discard": NEVER,
  "cube.remove": NEVER,
  "cube.join.add": { allow: "target", derive: joinAddTarget },
  "cube.join.remove": NEVER,
  "cube.change": singlePolicy("cube", "cube:", "Change cube"),
  "model.rename": NEVER,
  "metric.set_wording": NEVER,
  "cube.view.remove": NEVER,
  "dbt.remove": NEVER,
  "dbt.cleanup": NEVER,
  "dbt.snapshot.remove": NEVER,
  "dbt.seed.remove": NEVER,
  "term.publish": singlePolicy("id", "term:", "Save business term"),
  "term.remove": NEVER,
  // An event's or a skill's text carries who sees it (changesWhoSees).
  "event.publish": NEVER,
  "event.remove": NEVER,
  "context.publish": constantPolicy("Save brand context"),
  "skill.publish": NEVER,
  "skill.remove": NEVER,
  "app.set": { allow: "target", derive: appSetTarget },
  "app.workbook.create": NEVER,
  "app.workbook.edit": NEVER,
  "app.workbook.refresh": NEVER,
  "theme.series.set": NEVER,
  "app.discard": NEVER,
  "app.publish": singlePolicy("app", "app:", "Publish app"),
  "app.restore_version": NEVER,
  "hub.save": singlePolicy("id", "hub:", "Save hub"),
  "hub.remove": NEVER,
  "hub.restore": NEVER,
  "access.edit": NEVER,
  "access.person.invite": NEVER,
  "pin.add": { allow: "target", derive: pinAddTarget },
  "pin.remove": NEVER,
  "catalogue.save": NEVER,
  "working.save": NEVER,
  "working.edit": NEVER,
  "working.remove": NEVER,
  "example.create": NEVER,
  "example.share": NEVER,
  "example.remove": NEVER,
  "skill.create": NEVER,
  "skill.copy": NEVER,
  "skill.share": NEVER,
  "skill.edit": NEVER,
  "skill.switch": NEVER,
  "skill.request": NEVER,
  "skill.withdraw": NEVER,
  "skill.review": NEVER,
  "skill.delete": NEVER,
  "question.create": NEVER,
  "question.update": NEVER,
  "question.share": NEVER,
  "question.remove": NEVER,
  "note.wording": NEVER,
  "note.review": NEVER,
  "note.check": NEVER,
  "suggestion.approve": NEVER,
  "suggestion.dismiss": NEVER,
  "collection.remove": NEVER,
  "collection.start": NEVER,
  "collection.create": NEVER,
  "collection.change": NEVER,
  "collection.verify": NEVER,
  "note.link": NEVER,
  "app.remove": NEVER,
  "request.send": NEVER,
  "request.fulfil": NEVER,
  "request.cancel": NEVER,
  "template.create": NEVER,
  "template.share": NEVER,
  "note.save": NEVER,
  "note.verify": NEVER,
  "note.dispute": NEVER,
  "note.remove": NEVER,
  "alert.create": NEVER,
  "alert.update": NEVER,
  "alert.pause": singlePolicy("id", "alert:", "Pause alert"),
  "alert.resume": NEVER,
  "alert.remove": NEVER,
  "routine.create": NEVER,
  "routine.update": NEVER,
  "routine.pause": NEVER,
  "routine.resume": NEVER,
  "routine.remove": NEVER,
  "routine.run": NEVER,
  "routine.grant.revoke": NEVER,
  "home.set": constantPolicy("Update your Home"),
  "home.offer.mark": NEVER,
  "home.mirror.refresh": constantPolicy("Refresh Home numbers"),
  "token.create": NEVER,
  "token.revoke": NEVER,
  "feedback.file": NEVER,
  "load.start": singlePolicy("load", "load:", "Start load"),
  "load.schedule": loadSchedulePolicy(
    (load, schedule) => `Switch schedule ${schedule} for load ${load}`,
  ),
  "load.history.extend": singlePolicy("load", "load:", "Extend history for load"),
  "load.history.trim.apply": NEVER,
  "load.history.trim.rebuild": NEVER,
  "load.history.start": singlePolicy("load", "load:", "Load history for"),
  "load.history.cancel": NEVER,
  "load.cadence.set": loadSchedulePolicy(
    (load, schedule) => `Change cadence for load ${load} (${schedule})`,
  ),
  "load.time.set": loadSchedulePolicy(
    (load, schedule) => `Change schedule time for load ${load} (${schedule})`,
  ),
  "run.cancel": NEVER,
  "source.declare": singlePolicy("load", "load:", "Declare raw tables for"),
  "source.key.set": NEVER,
  "source.key.remove": NEVER,
  "source.add": sourcePolicy("Turn on source"),
  "source.table.add": { allow: "target", derive: sourceTableAddTarget },
  "source.table.remove": NEVER,
  "source.table.data.remove": NEVER,
  "source.remove": NEVER,
  "source.data.remove": NEVER,
  "source.schedule.add": sourcePolicy("Add schedule for"),
  "source.pipe.remove": NEVER,
};

/** Derives the concrete routine grant target and human label for a call, or undefined if disallowed. */
export function grantTargetOf(command: string, input: unknown): RoutineGrantTarget | undefined {
  const policy = ROUTINE_GRANT_POLICY[command];
  return policy?.allow === "target" && !changesWhoSees(command, input)
    ? policy.derive(input)
    : undefined;
}

/** Whether an existing routine grant covers this command call without prompt. */
export function grantMatches(
  grant: Pick<RoutineGrant, "command" | "target">,
  command: string,
  input: unknown,
): boolean {
  if (grant.command !== command || changesWhoSees(command, input)) {
    return false;
  }
  const policy = ROUTINE_GRANT_POLICY[command];
  if (policy?.allow !== "target") {
    return false;
  }
  if (policy.match !== undefined) {
    return policy.match(grant.target, input);
  }
  const derived = policy.derive(input);
  return derived !== undefined && derived.target === grant.target;
}

/**
 * Whether a grant's command may still hold one. A grant saved before its command became never
 * granted, such as event.publish, lets nothing run and is left out of what the routine shows.
 */
export function isGrantable({ command }: Pick<RoutineGrant, "command">): boolean {
  return ROUTINE_GRANT_POLICY[command]?.allow === "target";
}

/**
 * Adds a grant if `(command, target)` is not already present on the routine and its command may
 * hold one, so a card opened before a command became never granted saves nothing.
 */
export function addRoutineGrant(
  grants: readonly RoutineGrant[],
  grant: RoutineGrant,
): RoutineGrant[] {
  if (
    !isGrantable(grant) ||
    grants.some((each) => each.command === grant.command && each.target === grant.target)
  ) {
    return [...grants];
  }
  return [...grants, grant];
}
