// What each scheduled pass does, and when a process can't do it. open.ts runs them.
import { alertDelivery } from "../alerts/deliver.ts";
import { chatOffNow } from "../ai-calls/chat-off.ts";
import { CHAT_OFF } from "../ai/settings-file.ts";
import { runDueAlerts, type SchedulerParts } from "../alerts/scheduler.ts";
import { runDueSummaries } from "../apps/summary-pass.ts";
import type { Context } from "../command.ts";
import type { Config } from "../config.ts";
import { readClientConfig } from "../client-config/file.ts";
import { mailOf, type SendMail } from "../email.ts";
import { historyTrimBuildPass } from "./trim-builds.ts";
import { refreshHomeMirror, refreshIsDue } from "../home/mirror/refresh.ts";
import type { HomeMirror } from "../home/mirror/store.ts";
import { runDueRoutines } from "../routines/scheduler.ts";
import type { CommandStores } from "../store-types.ts";
import { dayOf, startOf } from "../usage/rollup.ts";
import { addDays } from "../dates/calendar.ts";
import { nextRun, parseCron } from "../schedule/cron.ts";
import type { Alone } from "../schedule/lease.ts";
import { ownerContext } from "./owner.ts";
import type { PassRecord } from "../schedule/pass-store.ts";
import type { PassName } from "../schedule/passes.ts";
import { kernelOf } from "./kernel.ts";
import { forgetOldRuns } from "./retention.ts";
import { drain } from "../work/steps.ts";

/** The stores the passes read and write. */
export interface ScheduleStores extends CommandStores {
  readonly rollUp: (today: string) => Promise<void>;
}

/** What the process running the passes gives them. */
export interface ScheduleServices {
  /** Told of each failure, by the pass it happened in. */
  readonly report: (pass: PassName, error: unknown) => void;
  /** Told what a pass did, in words and numbers that hold no one's data. */
  readonly log?: (event: string, fields: Readonly<Record<string, string | number>>) => void;
  /**
   * What the in-app agent does for a pass, asked at each pass, since an admin can choose its AI
   * models, or turn chat off, while the server runs. Unset outside the web server.
   */
  readonly agent?: () => Promise<
    Pick<Context, "routineRunner" | "summaryWriter" | "aiCatalog" | "conversations">
  >;
  /** The Home mirror, which only the web server opens. */
  readonly homeMirror?: HomeMirror | undefined;
  /** Sends email. Unset, Postmark does, where the email settings are set. Tests pass a stand-in. */
  readonly mail?: SendMail | undefined;
}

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

export interface Setting {
  readonly config: Config;
  readonly stores: ScheduleStores;
  readonly services: ScheduleServices;
}

/** What sends alerts' email, or undefined on a stack with none set up. */
export const mailFor = ({ config, services }: Setting): SendMail | undefined =>
  services.mail ?? mailOf(config);

/** What a run of an alert needs, for the pass and for alert.run. */
export function alertParts(setting: Setting, alone: Alone): Omit<SchedulerParts, "now" | "report"> {
  const { config, stores, services } = setting;
  return {
    store: stores.alerts,
    settings: async () => {
      const { timezone, alertSettings } = await readClientConfig(config.repoDir);
      return { timezone, ...alertSettings };
    },
    contextOf: async (owner) => ownerContext(config, owner, stores),
    deliver: alertDelivery(config, {
      mail: mailFor(setting),
      inbox: stores.inbox,
      conversations: async () => (await services.agent?.())?.conversations,
      sent: (kind, channel) => services.log?.("alert_message_sent", { kind, channel }),
      report: (error) => {
        services.report("alerts", error);
      },
    }),
    alone,
  };
}

const NO_MODEL =
  "This Dipper has no AI model for it. An admin chooses one with ai.models.set, or in Settings under AI and API keys.";

/** Why a pass that works through the web server's agent can't be made here, or can't be now. */
function throughAgent(
  { config: { repoDir }, services: { agent } }: Setting,
  what: string,
  port: "routineRunner" | "summaryWriter",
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
  // Held across passes, so a routine whose turn is still going isn't started again.
  const inFlight = new Map<string, Promise<void>>();
  return {
    about: "Starts each routine that is due, as its owner.",
    everyMinutes: 1,
    ...throughAgent(setting, "Starting routines needs", "routineRunner"),
    run: async ({ now, signal, report }) => {
      const runner = (await services.agent?.())?.routineRunner;
      if (runner === undefined) {
        return 0;
      }
      return runDueRoutines(
        {
          store: stores.routines,
          runner,
          settings: async () => {
            const { timezone } = await readClientConfig(config.repoDir);
            return { timezone };
          },
          contextOf: async (owner) => ownerContext(config, owner, stores),
          now,
          report,
          signal,
        },
        inFlight,
      );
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
            summaryWriter === undefined ? undefined : await ownerContext(config, owner, stores);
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
export function passesOf(setting: Setting, alone: Alone): Readonly<Record<PassName, Pass>> {
  return {
    alerts: {
      about: "Runs each alert's check that is due, as its owner, and emails what it finds.",
      everyMinutes: 1,
      run: async ({ now, report }) => runDueAlerts({ ...alertParts(setting, alone), now, report }),
    },
    routines: routinesPass(setting),
    summaries: summariesPass(setting),
    home_mirror: homeMirrorPass(setting),
    trim_builds: trimBuildsPass(setting),
    usage_rollup: rollupPass(setting),
    retention: {
      about: "Deletes alert runs after 90 days, and routine runs and finished work after 365.",
      everyMinutes: 1,
      run: async ({ now }) => forgetOldRuns(setting.stores, now()),
    },
    work: {
      about: "Does work that is due and that the web server, which looks each second, has missed.",
      everyMinutes: 1,
      run: async ({ now }) => drain(kernelOf(setting, now)),
    },
  };
}
