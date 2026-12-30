// Records each command call as a usage event (concept/measurement.md#usage-events). The registry
// runs every call on every surface through here, so no surface keeps a list of events.
import { randomUUID } from "node:crypto";
import Type from "typebox";
import { Value } from "typebox/value";
import { AppId } from "@dipper/contracts";
import { HubId } from "./hubs/schema.ts";
import type { Context } from "./command.ts";
import { CommandError, type ErrorCode } from "./errors.ts";
import { resolveOrigin } from "./tasks/activity.ts";
import { activityOrigin, type ActivityOrigin, type ActivityTarget } from "./usage/activity.ts";

/**
 * The commands a page runs to draw an app once it has opened it: each dataset, each input's
 * options, the theme and calendar its charts and dates use, and background draft checks. "The queries
 * that draw an app's components count once, as the app being opened", and the open is app.get,
 * which a page calls once for an app. So these aren't recorded where pages draw apps: the web app,
 * and the external MCP, whose view draws through the same tools. Nothing draws from the CLI, or
 * from a script that sends the web API a personal token, or for the in-app agent, so a call from
 * there is recorded as itself. A model that runs a dataset through the external MCP can't be told from a view drawing
 * one, and isn't recorded either.
 */
const DRAW_COMMANDS: ReadonlySet<string> = new Set([
  "home.widget.get",
  "app.draft.get",
  "app.summary",
  "app.summary.get",
  "dataset.run",
  "dataset.dimensions",
  "input.options",
  "theme.get",
  "calendar.get",
]);

/** The reads a page makes to draw the chat, again and again while it is open. */
const CHAT_READS: ReadonlySet<string> = new Set([
  "conversation.options",
  "conversation.list",
  "conversation.get",
  "conversation.read",
  "conversation.wait",
  "conversation.image.get",
  "conversation.answer.get",
  "conversation.ratings",
]);

// The signed-in UI refreshes these even when the person has done nothing. Its foreground
// checks are indistinguishable. Direct CLI, token, agent and MCP requests still count.
const PAGE_POLLS = new Set([
  "run.get",
  "run.list",
  "run.wait",
  "load.list",
  "load.history",
  "load.history.trim.status",
  "source.table.empty.status",
  "draft.check.get",
  "source.pipe.diagnose.get",
]);

/** Whether a call of the command from the surface gets a usage event of its own. */
function isRecorded(command: string, surface: Context["surface"]): boolean {
  if (surface.name === "web" && surface.via === "render") {
    return false;
  }
  const page = surface.name === "web" && surface.via !== "token";
  if (page && PAGE_POLLS.has(command)) {
    return false;
  }
  const draws = surface.name === "mcp" || page;
  return !draws || !(DRAW_COMMANDS.has(command) || CHAT_READS.has(command));
}

const NamesHub = Type.Object({ hub: HubId });
const NamesApp = Type.Object({ app: AppId });

/**
 * The app a call touched: its input's `app`, as every command names one, when it has the form of
 * an app id. Any other text there is left out, and nothing else of the input is read. Only a call
 * that worked touched its app: one that failed may name an app that doesn't exist, or that the
 * person can't see, so its `app` is only what the caller typed, and recording it would keep that
 * text in the daily totals for the contract term.
 */
function touchedApp(command: string, input: unknown, ok: boolean): string | null {
  // Browser CSVs link only checked identities. Never carry restricted names into totals.
  if (command === "export.browser") {
    return null;
  }
  if (command === "hub.get") {
    return ok && Value.Check(NamesHub, input) ? input.hub : null;
  }
  return ok && Value.Check(NamesApp, input) ? input.app : null;
}

/** A call the registry is about to run. */
interface Call {
  readonly command: string;
  readonly input: unknown;
  readonly context: Context;
}

/**
 * What a signed-in person starts themselves: a message, and the runs the web app starts only when
 * they press a button. Add a command only while no page calls it on a timer, on load or to draw.
 */
const PRESSED: ReadonlySet<string> = new Set([
  "conversation.send",
  "analysis.run",
  "app.workbook.refresh",
  "dbt.cleanup",
  "dbt.project.check",
  "dbt.project.publish",
  "load.history.adopt.apply",
  "load.history.adopt.preview",
  "load.history.start",
  "load.history.trim.apply",
  "load.history.trim.preview",
  "load.history.trim.rebuild",
  "load.start",
  "routine.run",
  "source.table.empty.apply",
  "source.table.empty.preview",
]);

/** A call that carries an origin keeps it, so nothing an agent, script, custom app or schedule
 * runs can start a human request of its own. Otherwise the server's own reading of the
 * credential decides. A token, CLI call or any other web request proves nothing about its trigger. */
async function originFor({ context, command }: Call): Promise<ActivityOrigin> {
  const { activity, person, surface } = context;
  if (activity !== undefined) {
    return resolveOrigin(
      context,
      surface.name === "sandbox" ? { ...activity, executor: "sandbox" } : activity,
    );
  }
  if (PRESSED.has(command) && surface.name === "web" && surface.via === "session") {
    return activityOrigin({
      trigger: "human",
      executor: "caller",
      initiator: person.email.toLowerCase(),
    });
  }
  const executor = surface.name === "chat" ? "agent" : "caller";
  return activityOrigin({
    trigger: "unknown",
    initiator: null,
    executor: surface.name === "sandbox" ? "sandbox" : executor,
  });
}

/** Project only owner-validated fields, even if a richer object reaches this function. */
function targetOf({ subject, revision, variant }: ActivityTarget) {
  return {
    ...(subject && { subject: { kind: subject.kind, id: subject.id } }),
    ...(subject && revision !== undefined && { revision }),
    ...(variant && { variant }),
  };
}

interface Result {
  readonly ok: boolean;
  readonly error?: { readonly code: ErrorCode };
}

/** A tool call can count towards personal suggestions only with positive evidence of privacy. */
function privateChat({ origin, surface }: Context): boolean {
  return (
    (surface.name === "chat" || (surface.name === "sandbox" && surface.within?.name === "chat")) &&
    origin !== undefined &&
    !origin.shared &&
    origin.routine === undefined
  );
}

/** Each attempt gets a fresh ID. A nested call sees the same root and its immediate
 * parent; concurrent or later calls using the original context cannot inherit either. */
export async function recorded<T extends Result>(
  call: Call,
  run: (current: Context) => Promise<T>,
): Promise<T> {
  const { context, input, command } = call;
  const { usage, now, person, surface } = context;
  if (usage === undefined || !isRecorded(command, surface)) {
    return run({ ...context, activityTarget: undefined, activityRetry: undefined });
  }
  let origin = await originFor(call);
  const attemptId = randomUUID();
  const started = now();
  let target: ActivityTarget = {};
  let log: typeof usage | undefined = usage;
  const current: Context = {
    ...context,
    activityMoved: () => {
      log = undefined;
    },
    activity: { ...origin, parentId: attemptId },
    activityRetry: ({ rootId, trigger, initiator }) => {
      origin = { ...origin, rootId, trigger, initiator };
    },
    activityTarget: (checked) => {
      target = checked;
    },
  };
  const record = (ok: boolean, reason?: ErrorCode | "unexpected"): void => {
    try {
      log?.record({
        at: started.toISOString(),
        command,
        person: person.email.toLowerCase(),
        surface: surface.name,
        app: touchedApp(command, input, ok),
        ms: Math.max(0, now().getTime() - started.getTime()),
        ok,
        activity: {
          ...origin,
          attemptId,
          ...(privateChat(context) && { privateChat: true as const }),
          ...(typeof context.principalId === "string" && { principalId: context.principalId }),
          ...(ok && targetOf(target)),
          ...(reason && { reason }),
        },
      });
    } catch {
      // The normal log reports lost writes itself. If a surface's sink throws synchronously,
      // drop the attempt rather than retrying an effect or changing its answer.
      return;
    }
  };
  let answer;
  try {
    answer = await run(current);
  } catch (error) {
    record(false, error instanceof CommandError ? error.code : "unexpected");
    throw error;
  }
  record(answer.ok, answer.error?.code);
  return answer;
}
