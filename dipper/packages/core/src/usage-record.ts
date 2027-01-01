// Records each command call as a usage event (concept/measurement.md#usage-events). The registry
// runs every call on every surface through here, so no surface keeps a list of events.
import Type from "typebox";
import { Value } from "typebox/value";
import { AppId } from "@dipper/contracts";
import { HubId } from "./hubs/schema.ts";
import type { Context } from "./command.ts";
import { appNamed } from "./json.ts";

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
  "source.table.empty.status",
  "draft.check.get",
  "source.pipe.diagnose.get",
]);

/** A page draws an app's draft again and again while it is reviewed. */
const readsAppDraft = (command: string, input: unknown): boolean =>
  command === "draft.get" && appNamed(input) !== undefined;

/** Whether a call of the command from the surface gets a usage event of its own. */
function isRecorded(command: string, input: unknown, surface: Context["surface"]): boolean {
  if (surface.name === "web" && surface.via === "render") {
    return false;
  }
  const page = surface.name === "web" && surface.via !== "token";
  if (page && PAGE_POLLS.has(command)) {
    return false;
  }
  const draws = surface.name === "mcp" || page;
  return (
    !draws ||
    !(DRAW_COMMANDS.has(command) || readsAppDraft(command, input) || CHAT_READS.has(command))
  );
}

const NamesHub = Type.Object({ hub: HubId });

/**
 * The app a call touched: its input's `app`, as every command names one, when it has the form of
 * an app id. Any other text there is left out, and nothing else of the input is read. Only a call
 * that worked touched its app: one that failed may name an app that doesn't exist, or that the
 * person can't see, so its `app` is only what the caller typed, and recording it would keep that
 * text in the daily totals for the contract term.
 */
function touchedApp(command: string, input: unknown, ok: boolean): string | null {
  // A CSV download names its app to the audit log alone. Totals never carry a restricted name.
  if (command === "export.browser") {
    return null;
  }
  if (command === "hub.get") {
    return ok && Value.Check(NamesHub, input) ? input.hub : null;
  }
  const app = appNamed(input);
  return ok && Value.Check(AppId, app) ? app : null;
}

/** A call the registry is about to run. */
interface Call {
  readonly command: string;
  readonly input: unknown;
  readonly context: Context;
}

interface Result {
  readonly ok: boolean;
}

/** Runs the call, and records it once it ends, however it ends. */
export async function recorded<T extends Result>(
  { command, input, context }: Call,
  run: (current: Context) => Promise<T>,
): Promise<T> {
  const { usage, now, person, surface } = context;
  if (usage === undefined || !isRecorded(command, input, surface)) {
    return run(context);
  }
  const started = now();
  let apart = false;
  const current: Context = {
    ...context,
    runsApart: () => {
      apart = true;
    },
  };
  const record = (ok: boolean): void => {
    if (apart) {
      return;
    }
    try {
      usage.record({
        at: started.toISOString(),
        command,
        person: person.email.toLowerCase(),
        surface: surface.name,
        app: touchedApp(command, input, ok),
        ms: Math.max(0, now().getTime() - started.getTime()),
        ok,
      });
    } catch {
      // The normal log reports lost writes itself. If a surface's sink throws synchronously,
      // drop the event rather than retrying an effect or changing its answer.
      return;
    }
  };
  let answer;
  try {
    answer = await run(current);
  } catch (error) {
    record(false);
    throw error;
  }
  record(answer.ok);
  return answer;
}
