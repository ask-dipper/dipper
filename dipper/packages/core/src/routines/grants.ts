// Routine-scoped permission grantability and target-key extraction (concept/routines.md).
// Exhaustively classifies every command that asks first (plus web.read) so destructive,
// access-changing, external, and routine-modifying commands can never become auto-allowable. A call
// that can change who sees something, as changesWhoSees in auto-allow.ts says, is never granted.
import { directConfirmation } from "../library/confirmation.ts";
import { changesWhoSees } from "../auto-allow.ts";
import type { RoutineGrant } from "./schema.ts";

/** The concrete resource target derived from an eligible command call. */
interface RoutineGrantTarget {
  readonly target: string;
  readonly label: string;
}

type Fields = Readonly<Record<string, unknown>>;
type DeriveTarget = (fields: Fields) => RoutineGrantTarget | undefined;
type MatchTarget = (grantedTarget: string, fields: Fields) => boolean;

/** How a command behaves for standing routine permissions: never, or scoped to one target. */
type RoutineGrantPolicy =
  | { readonly allow: "never" }
  | {
      readonly allow: "target";
      readonly derive: DeriveTarget;
      readonly match?: MatchTarget;
    };

const NEVER: RoutineGrantPolicy = { allow: "never" };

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
    allow: "target",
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
  return { allow: "target", derive: () => ({ target: "*", label }) };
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
    allow: "target",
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

/**
 * Exhaustive grantability classification for web.read and every command whose asksFirst check can
 * return true. Enforced against the full registry by grants.test.ts.
 */
export const ROUTINE_GRANT_POLICY: Readonly<Record<string, RoutineGrantPolicy>> = {
  "web.read": { allow: "target", derive: webReadTarget, match: webReadMatches },
  // Outside services: what the chat may reach there, and with whose sign-in.
  "mcp.server.add": NEVER,
  "mcp.server.edit": NEVER,
  "mcp.server.remove": NEVER,
  "mcp.limit.set": NEVER,
  "mcp.choice.set": NEVER,
  "mcp.call": NEVER,
  "mcp.signin.start": NEVER,
  "mcp.signin.finish": NEVER,
  "mcp.signout": NEVER,
  "mcp.secret.set": NEVER,
  "mcp.secret.remove": NEVER,
  "app.add_answer": NEVER,
  "app.summary": NEVER,
  "draft.publish": onFields(["kind", "name"], (kind, name) => ({
    target: `${kind}:${name}`,
    label: `Publish ${kind} ${name}`,
  })),
  "draft.discard": NEVER,
  "cube.remove": NEVER,
  "cube.join.add": onFields(["cube", "to"], (cube, to) => ({
    target: `cube:${cube}->${to}`,
    label: `Add join from ${cube} to ${to}`,
  })),
  "cube.join.remove": NEVER,
  "cube.organize": NEVER,
  "cube.change": singlePolicy("cube", "cube:", "Change cube"),
  "model.rename": NEVER,
  "metric.set_wording": NEVER,
  "cube.view.remove": NEVER,
  "dbt.remove": NEVER,
  "dbt.cleanup": NEVER,
  "dbt.snapshot.remove": NEVER,
  "dbt.project.edit": NEVER,
  "dbt.seed.remove": NEVER,
  "term.publish": singlePolicy("id", "term:", "Save business term"),
  "term.remove": NEVER,
  // An event's or a skill's text carries who sees it (changesWhoSees).
  "event.publish": NEVER,
  "event.remove": NEVER,
  "context.publish": constantPolicy("Save brand context"),
  "skill.publish": NEVER,
  "skill.remove": NEVER,
  "function.remove": NEVER,
  "app.set": { allow: "target", derive: appSetTarget },
  "app.folder.rename": NEVER,
  "app.workbook.create": NEVER,
  "app.workbook.edit": NEVER,
  "app.workbook.refresh": NEVER,
  "theme.series.set": NEVER,
  "usage.limits.set": NEVER,
  "ai.models.set": NEVER,
  "ai.model.test": NEVER,
  "ai.key.set": NEVER,
  "ai.key.remove": NEVER,
  "ai.provider.save": NEVER,
  "ai.provider.remove": NEVER,
  "app.discard": NEVER,
  "app.publish": { allow: "target", derive: appPublishTarget },
  "app.restore_version": NEVER,
  "hub.save": singlePolicy("id", "hub:", "Save hub"),
  "hub.remove": NEVER,
  "hub.restore": NEVER,
  "access.edit": NEVER,
  "access.person.invite": NEVER,
  "pin.add": { allow: "target", derive: pinAddTarget },
  "pin.remove": NEVER,
  ...directConfirmation(NEVER),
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
  "routine.grant.add": NEVER,
  "conversation.create": NEVER,
  "conversation.send": NEVER,
  "conversation.answer": NEVER,
  "conversation.withdraw": NEVER,
  "conversation.stop": NEVER,
  "conversation.read": NEVER,
  "conversation.remove": NEVER,
  "conversation.set": NEVER,
  "conversation.rate": NEVER,
  "home.set": constantPolicy("Update your Home"),
  "home.offer.mark": NEVER,
  "home.layout.edit": NEVER,
  "home.starter.set": NEVER,
  "home.greeting.mark": NEVER,
  "home.mirror.refresh": constantPolicy("Refresh Home numbers"),
  "person.name.set": NEVER,
  "connection.revoke": NEVER,
  "session.revoke": NEVER,
  "token.create": NEVER,
  "token.revoke": NEVER,
  "feedback.file": NEVER,
  "load.start": singlePolicy("load", "load:", "Start load"),
  "lake.move.start": NEVER,
  "load.schedule.apply": NEVER,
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
  "source.table.empty.apply": NEVER,
  "source.remove": NEVER,
  "source.data.remove": NEVER,
  "source.schedule.add": sourcePolicy("Add schedule for"),
  "source.pipe.remove": NEVER,
};

/** The command's policy and the call's fields, when a grant may cover this call. */
function grantableCall(command: string, input: unknown) {
  const policy = ROUTINE_GRANT_POLICY[command];
  const fields = recordOf(input);
  return policy?.allow !== "target" || fields === undefined || changesWhoSees(command, input)
    ? undefined
    : { policy, fields };
}

/** Derives the concrete routine grant target and human label for a call, or undefined if disallowed. */
export function grantTargetOf(command: string, input: unknown): RoutineGrantTarget | undefined {
  const call = grantableCall(command, input);
  return call?.policy.derive(call.fields);
}

/** Whether an existing routine grant covers this command call without prompt. */
export function grantMatches(
  grant: Pick<RoutineGrant, "command" | "target">,
  command: string,
  input: unknown,
): boolean {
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
