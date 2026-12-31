// What each scheduled pass does, and when a process can't do it. open.ts runs them.
import { chatOffNow } from "../ai-calls/chat-off.ts";
import { CHAT_OFF } from "../ai/settings-file.ts";
import { startDueChecks } from "../routines/checks/task.ts";
import { runDueSummaries } from "../apps/summary-pass.ts";
import { readClientConfig } from "../client-config/file.ts";
import { historyTrimBuildPass } from "./trim-builds.ts";
import { refreshHomeMirror, refreshIsDue } from "../home/mirror/refresh.ts";
import { startDue } from "../routines/due.ts";
import { lenderGone, withManagers } from "../routines/workspace.ts";
import { dayOf, startOf } from "../usage/rollup.ts";
import { addDays } from "../dates/calendar.ts";
import { nextRun, parseCron } from "../schedule/cron.ts";
import { checkParts, mailFor } from "./checks.ts";
import { ownerContext } from "./owner.ts";
import type { Setting } from "./setting.ts";
import type { PassRecord } from "../schedule/pass-store.ts";
import type { PassName } from "../schedule/passes.ts";
import { kernelOf } from "./kernel.ts";
import { tellAdmins } from "./needing.ts";
import { sendNews } from "./news.ts";
import { sendSuggestions } from "./suggestions.ts";
import { forgetOldRuns } from "./retention.ts";
import { advance, drain } from "../kernel/steps.ts";

/** One pass being made. */
interface PassTurn {
  readonly now: () => Date;
  readonly signal: AbortSignal | undefined;
  /** Told of a failure in one thing the pass did. The rest is still done. */
  readonly report: (error: unknown) => void;
  /** The pass as it was kept before this turn, for one that runs once a day. */
  readonly last: PassRecord | undefined;
}

export interface Pass {
  readonly about: string;
  readonly everyMinutes: number;
  /** What this process lacks to make the pass, for as long as it runs. */
  readonly missing?: string | undefined;
  /** Why there is nothing to make now, such as chat being off, where that can change. */
  readonly off?: () => Promise<string | undefined>;
  /** Does what is due, and resolves with how many things that was. */
  readonly run: (turn: PassTurn) => Promise<number>;
  /** When it next has work, for one that keeps its own time, or that it has some at its next turn. */
  readonly next?: (now: Date, last: PassRecord) => Promise<Date | "next turn" | undefined>;
}

const NO_MODEL =
  "This Dipper has no AI model for it. An admin chooses one with ai.models.set, or in Settings under AI and API keys.";

/** Why a pass that works through the web server's agent can't be made here, or can't be now. */
function throughAgent(
  { config: { repoDir }, services: { agent } }: Setting,
  what: string,
  port: "summaryWriter",
): Pick<Pass, "missing" | "off"> {
  if (agent === undefined) {
    return {
      missing: `${what} Dipper's running web server. Start it, or run this command through it.`,
    };
  }
  return {
    off: async () => {
      const { [port]: does, aiCatalog } = await agent();
      if (does !== undefined) {
        return undefined;
      }
      return (await chatOffNow({ repoDir, aiCatalog })) === "off" ? CHAT_OFF.off : NO_MODEL;
    },
  };
}

function routinesPass(setting: Setting): Pass {
  const { config, stores, services } = setting;
  return {
    about:
      "Starts each routine that is due or whose check turned true, as its owner. One with a prompt waits while chat is off.",
    everyMinutes: 1,
    run: async ({ now, signal, report }) => {
      const runner = (await services.agent?.())?.routineRunner;
      // While chat is off, a routine that needs it stays due and nothing is recorded.
      const chat = runner !== undefined && (await runner.off()) === undefined;
      const { timezone } = await readClientConfig(config.repoDir);
      const kernel = kernelOf(setting, now);
      const store = {
        ...withManagers(stores.routines, config.repoDir),
        mail: mailFor(setting),
        report,
      };
      const from = { repoDir: config.repoDir, mcp: services.mcp };
      const started = await startDue({
        ...{ kernel, store, timezone, chat, report, signal },
        lenderGone: async (routine) => lenderGone(from, routine),
      });
      await Promise.all(started.map(async (id) => advance(kernel, id)));
      return started.length;
    },
  };
}

function summariesPass(setting: Setting): Pass {
  const { config, stores, services } = setting;
  return {
    about: "Writes each published app's dynamic summaries that are due, as the app's owner.",
    everyMinutes: 1,
    ...throughAgent(setting, "Writing summaries needs", "summaryWriter"),
    run: async ({ now, report }) => {
      const { weekStart } = await readClientConfig(config.repoDir);
      return runDueSummaries({
        repoDir: config.repoDir,
        weekStart,
        contextOf: async (owner) => {
          // An admin may turn chat off while a long pass runs.
          const summaryWriter = (await services.agent?.())?.summaryWriter;
          const context =
            summaryWriter === undefined ? undefined : await ownerContext(config, owner, { stores });
          return context && { ...context, now, summaryWriter };
        },
        now,
        report,
      });
    },
  };
}

function homeMirrorPass({ config, stores, services }: Setting): Pass {
  const { homeMirror } = services;
  const scheduleOf = async () => {
    const { homeRefresh, timezone } = await readClientConfig(config.repoDir);
    return { cron: homeRefresh, timezone };
  };
  return {
    about: "Reads Home's number tiles again when home.refresh in dipper.config.yaml says to.",
    everyMinutes: 1,
    missing:
      homeMirror === undefined
        ? "The web server keeps the Home mirror in its data folder, and this process has none open."
        : undefined,
    run: async ({ now }) => {
      if (
        homeMirror === undefined ||
        !(await refreshIsDue(homeMirror, await scheduleOf(), now()))
      ) {
        return 0;
      }
      const client = await readClientConfig(config.repoDir);
      const refreshed = await refreshHomeMirror({
        cube: config.cube,
        repoDir: config.repoDir,
        timezone: client.timezone,
        weekStart: client.weekStart,
        homeMetrics: client.homeMetrics,
        homeDesks: stores.homeDesks,
        pulse: stores.pulse,
        homeMirror,
        now,
      });
      // A tile Cube couldn't answer is logged as a count, never by its metric.
      services.log?.("home_mirror_refreshed", { ...refreshed });
      return refreshed.tiles;
    },
    next: async (now) => {
      const { cron, timezone } = await scheduleOf();
      return nextRun(parseCron(cron), { timezone }, now);
    },
  };
}

function trimBuildsPass({ config, stores }: Setting): Pass {
  // The pass remembers the trims it has handled, so it is made once and told where to report.
  let report: PassTurn["report"] = () => undefined;
  const pass = historyTrimBuildPass(config, stores, (error) => {
    report(error);
  });
  return {
    about: "Starts the reporting build each finished history trim still needs.",
    everyMinutes: 1,
    missing:
      pass === undefined
        ? "This Dipper isn't connected to Dagster. Set DIPPER_DAGSTER_URL."
        : undefined,
    run: async (turn) => {
      ({ report } = turn);
      return (await pass?.(turn.signal)) ?? 0;
    },
  };
}

/** Whether the day's usage rollup worked. */
const rolledUp = (last: PassRecord | undefined, today: string): boolean =>
  last !== undefined && last.succeededAt !== null && dayOf(last.succeededAt) === today;

/** Rolls up once for each UTC day. A turn that fails is tried again the next hour. */
function rollupPass({ stores }: Setting): Pass {
  return {
    about:
      "Adds each finished day's usage to the daily totals and deletes named events after 90 days.",
    everyMinutes: 60,
    run: async ({ now, last }) => {
      const today = dayOf(now());
      if (rolledUp(last, today)) {
        return 0;
      }
      await stores.rollUp(today);
      return 1;
    },
    next: async (now, last) => {
      const today = dayOf(now);
      return Promise.resolve(
        rolledUp(last, today) ? new Date(startOf(addDays(today, 1))) : "next turn",
      );
    },
  };
}

/** Every pass, over this process's stores and services. */
export function passesOf(setting: Setting): Readonly<Record<PassName, Pass>> {
  return {
    checks: {
      about: "Runs each routine's check that is due, as its owner, and tells them when it is true.",
      everyMinutes: 1,
      run: async ({ now, report, signal }) => {
        const kernel = kernelOf(setting, now, report);
        const started = await startDueChecks({
          kernel,
          parts: checkParts(setting, report),
          signal,
        });
        // One at a time, so many checks due at once don't all query the warehouse together.
        for (const id of started) {
          await advance(kernel, id);
        }
        return started.length;
      },
    },
    routines: routinesPass(setting),
    summaries: summariesPass(setting),
    home_mirror: homeMirrorPass(setting),
    trim_builds: trimBuildsPass(setting),
    usage_rollup: rollupPass(setting),
    retention: {
      about:
        "Deletes checks' runs after 90 days, finished work, such as routine runs, after 365, and draft records a custom app's publish left out after 30.",
      everyMinutes: 1,
      run: async ({ now }) => forgetOldRuns(setting.stores, now()),
    },
    work: {
      about:
        "Does work that is due and that the web server, which looks each second, has missed, and tells admins of work that needs someone.",
      everyMinutes: 1,
      run: async ({ now }) => {
        const kernel = kernelOf(setting, now);
        const moved = await drain(kernel);
        await tellAdmins(kernel, setting.stores.inbox, setting.config.repoDir);
        return moved;
      },
    },
    news: {
      about: "Sends what a release added to the Inbox of each person who can use it, once.",
      everyMinutes: 60,
      run: async ({ now }) => {
        const { config, stores } = setting;
        const { timezone } = await readClientConfig(config.repoDir);
        return sendNews(stores, { repoDir: config.repoDir, timezone, now: now() });
      },
    },
    suggestions: {
      about:
        "Looks for work each person repeats, only for those who said yes and after they do more of it, and sends one suggestion to their Inbox.",
      everyMinutes: 5,
      run: async (turn) => sendSuggestions(setting, turn),
    },
  };
}
