// Routine-scoped permission grantability and target-key extraction (concept/routines.md).
// A command that isn't listed can't be granted, so a new destructive one can never become
// auto-allowable by accident. Never list one that destroys something, changes access, reaches outside
// Dipper, or changes a routine. A call that can change who sees something, as changesWhoSees in
// auto-allow.ts says, is never granted.
import { changesWhoSees, givesOnlySchedule } from "../auto-allow.ts";
import { presetChanges } from "../loads/calendar.ts";
import { pastLimitTarget, takesPastLimit } from "../past-limit.ts";
import type { RoutineGrant } from "./schema.ts";

/** The concrete resource target derived from an eligible command call. */
interface RoutineGrantTarget {
  readonly target: string;
  readonly label: string;
}

type Fields = Readonly<Record<string, unknown>>;
type DeriveTarget = (fields: Fields) => RoutineGrantTarget | undefined;
type MatchTarget = (grantedTarget: string, fields: Fields) => boolean;

/** The one target a standing routine permission for a command covers. */
interface RoutineGrantPolicy {
  readonly derive: DeriveTarget;
  readonly match?: MatchTarget;
}

const ENCODED_TRAVERSAL = /%2e|%2f|%5c/i;

function recordOf(input: unknown): Fields | undefined {
  if (typeof input !== "object" || input === null || Array.isArray(input)) {
    return undefined;
  }
  return Object.fromEntries(Object.entries(input));
}

function nonEmpty(fields: Fields, key: string): string | undefined {
  const value = fields[key];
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

function webReadTarget(fields: Fields): RoutineGrantTarget | undefined {
  const raw = nonEmpty(fields, "url");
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

function webReadMatches(grantedTarget: string, fields: Fields): boolean {
  if (parsedWebUrl(grantedTarget) === undefined) {
    return false;
  }
  const derived = webReadTarget(fields);
  if (derived === undefined) {
    return false;
  }
  if (grantedTarget.endsWith("/")) {
    return derived.target === grantedTarget || derived.target.startsWith(grantedTarget);
  }
  return derived.target === grantedTarget || derived.target.startsWith(`${grantedTarget}/`);
}

/** A grant on the text fields named, all of which the call must give. */
function onFields(
  keys: readonly string[],
  write: (...values: string[]) => RoutineGrantTarget,
): RoutineGrantPolicy {
  return {
    derive: (fields) => {
      const values = keys.flatMap((key) => nonEmpty(fields, key) ?? []);
      return values.length === keys.length ? write(...values) : undefined;
    },
  };
}

function singlePolicy(key: string, prefix: string, labelPrefix: string): RoutineGrantPolicy {
  return onFields([key], (value) => ({
    target: `${prefix}${value}`,
    label: `${labelPrefix} ${value}`,
  }));
}

function loadSchedulePolicy(
  makeLabel: (load: string, schedule: string) => string,
): RoutineGrantPolicy {
  return onFields(["load", "schedule"], (load, schedule) => ({
    target: `load:${load}:${schedule}`,
    label: makeLabel(load, schedule),
  }));
}

function constantPolicy(label: string): RoutineGrantPolicy {
  return { derive: () => ({ target: "*", label }) };
}

function appSetTarget(fields: Fields): RoutineGrantTarget | undefined {
  const app = nonEmpty(fields, "app");
  return app === undefined || fields["archived"] !== undefined
    ? undefined
    : { target: `app:${app}`, label: `Update settings for app ${app}` };
}

/** A standing permission never covers accepting failed checks: a person does that each time. */
function appPublishTarget(fields: Fields): RoutineGrantTarget | undefined {
  const app = nonEmpty(fields, "app");
  return app === undefined || fields["acknowledge"] !== undefined
    ? undefined
    : { target: `app:${app}`, label: `Publish app ${app}` };
}

function pinAddTarget(fields: Fields): RoutineGrantTarget | undefined {
  const app = nonEmpty(fields, "app");
  if (app !== undefined) {
    return { target: `app:${app}`, label: `Pin app ${app}` };
  }
  const hub = nonEmpty(fields, "hub");
  return hub === undefined ? undefined : { target: `hub:${hub}`, label: `Pin hub ${hub}` };
}

/** The connection named, null when the call names none, or undefined for one it can't name. */
function sourceConnection(fields: Fields): string | null | undefined {
  return fields["connection"] === undefined ? null : nonEmpty(fields, "connection");
}

function sourcePolicy(labelPrefix: string): RoutineGrantPolicy {
  return {
    derive: (fields) => {
      const source = nonEmpty(fields, "source");
      const connection = sourceConnection(fields);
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

function sourceTableAddTarget(fields: Fields): RoutineGrantTarget | undefined {
  const source = nonEmpty(fields, "source");
  const table = nonEmpty(fields, "table");
  const connection = sourceConnection(fields);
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

/** One schedule's cadence or time of day. A calendar, a pause, an undo or a batch is always asked about. */
function presetTarget(fields: Fields): RoutineGrantTarget | undefined {
  const [change, ...others] = presetChanges(fields);
  return change === undefined || others.length > 0
    ? undefined
    : {
        target: `load:${change.load}:${change.schedule}`,
        label: `Change how often or when load ${change.load} runs (${change.schedule})`,
      };
}

/** Every command a routine may hold permission for, with the one thing a permission covers. */
export const ROUTINE_GRANT_POLICY: Readonly<Record<string, RoutineGrantPolicy>> = {
  "web.read": { derive: webReadTarget, match: webReadMatches },
  "draft.publish": onFields(["kind", "name"], (kind, name) => ({
    target: `${kind}:${name}`,
    label: `Publish ${kind} ${name}`,
  })),
  "cube.join.add": onFields(["cube", "to"], (cube, to) => ({
    target: `cube:${cube}->${to}`,
    label: `Add join from ${cube} to ${to}`,
  })),
  "cube.change": singlePolicy("cube", "cube:", "Change cube"),
  "app.set": { derive: appSetTarget },
  "app.publish": { derive: appPublishTarget },
  "hub.save": singlePolicy("id", "hub:", "Save hub"),
  "pin.add": { derive: pinAddTarget },
  "home.set": constantPolicy("Update your Home"),
  "home.mirror.refresh": constantPolicy("Refresh Home numbers"),
  "load.start": singlePolicy("load", "load:", "Start load"),
  "load.schedule": loadSchedulePolicy(
    (load, schedule) => `Switch schedule ${schedule} for load ${load}`,
  ),
  "load.history.extend": singlePolicy("load", "load:", "Extend history for load"),
  "load.history.start": singlePolicy("load", "load:", "Load history for"),
  "load.schedule.apply": { derive: presetTarget },
  "source.declare": singlePolicy("load", "load:", "Declare raw tables for"),
  "source.add": sourcePolicy("Turn on source"),
  "source.table.add": { derive: sourceTableAddTarget },
  "source.set": {
    derive: (fields) =>
      givesOnlySchedule(fields) ? sourcePolicy("Add schedule for").derive(fields) : undefined,
  },
};

/** The command's policy and the call's fields, when a grant may cover this call. */
function grantableCall(command: string, input: unknown) {
  const policy = ROUTINE_GRANT_POLICY[command];
  const fields = recordOf(input);
  return policy === undefined || fields === undefined || changesWhoSees(command, input)
    ? undefined
    : { policy, fields };
}

/** Derives the concrete routine grant target and human label for a call, or undefined if disallowed. */
export function grantTargetOf(command: string, input: unknown): RoutineGrantTarget | undefined {
  const longer = pastLimitTarget(command, input);
  if (longer !== undefined) {
    return longer;
  }
  const call = grantableCall(command, input);
  return call?.policy.derive(call.fields);
}

/** Whether an existing routine grant covers this command call without prompt. */
export function grantMatches(
  grant: Pick<RoutineGrant, "command" | "target">,
  command: string,
  input: unknown,
): boolean {
  if (grant.command === command && grant.target === pastLimitTarget(command, input)?.target) {
    return true;
  }
  const call = grant.command === command ? grantableCall(command, input) : undefined;
  if (call === undefined) {
    return false;
  }
  const { policy, fields } = call;
  return policy.match === undefined
    ? policy.derive(fields)?.target === grant.target
    : policy.match(grant.target, fields);
}

/**
 * Whether a grant may still be held. One saved before its command, or its kind of draft, became
 * never granted, such as event.publish or a metric's draft, lets nothing run and is left out of
 * what the routine shows.
 */
export function isGrantable({
  command,
  target,
}: Pick<RoutineGrant, "command" | "target">): boolean {
  // A draft's target starts with its kind, as metric:orders.aov does.
  const [kind] = target.split(":");
  if (takesPastLimit(command)) {
    return kind === "limit";
  }
  return ROUTINE_GRANT_POLICY[command] !== undefined && !changesWhoSees(command, { kind });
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
