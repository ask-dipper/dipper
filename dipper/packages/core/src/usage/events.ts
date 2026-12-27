// Usage events (concept/measurement.md#usage-events): one row per command call, with what ran and
// never what was said. The stack's Postgres keeps them, and whoever starts a surface hands its
// log to commands, as with tokens.
import Type, { type Static } from "typebox";
import type { Activity } from "./activity.ts";

/**
 * One command call. These fields are all a log ever receives, so it can't hold a command's
 * arguments, its result, or the text of a question.
 */
export interface UsageEvent {
  /** When the call started, as an ISO 8601 instant. */
  readonly at: string;
  /** The command's name, such as query.run. */
  readonly command: string;
  /** The caller's email, in lowercase, or "dipper" for a pass Dipper made itself. */
  readonly person: string;
  readonly surface: "cli" | "mcp" | "web" | "chat" | "schedule" | "sandbox";
  /** The app the call touched, or the hub ID for a successful hub.get. */
  readonly app: string | null;
  /** How long the call took, in milliseconds. */
  readonly ms: number;
  /** Whether the command worked. */
  readonly ok: boolean;
  /** Missing on legacy rows. Never infer a trigger from the surface. */
  readonly activity?: Activity;
}

/** An app the person opened, with the last time they did. */
export const RecentApp = Type.Object({
  id: Type.String(),
  kind: Type.Optional(Type.Literal("hub")),
  /** The last time the person opened the app, as an ISO 8601 instant. */
  openedAt: Type.String(),
});
export type RecentApp = Static<typeof RecentApp>;

/** Internal only. The person sees a slug only after resolving this reference again. */
export type Opening = RecentApp & { readonly subject?: Activity["subject"] };

/** One day's calls of one command, from one surface, on one app. It names nobody. */
export const DailyTotal = Type.Object({
  day: Type.String({ description: "The UTC day, such as 2026-11-18." }),
  command: Type.String(),
  surface: Type.String({
    description: "Where the calls came from. schedule is Dipper's own work.",
  }),
  app: Type.String({ description: "The app, or empty for calls that touched none." }),
  calls: Type.Integer({ description: "Individual attempts, including retries." }),
  requests: Type.Union([Type.Integer(), Type.Null()], {
    description:
      "Distinct root requests in this row. Null when an attempt predates attribution. Roots can repeat across rows.",
  }),
  failures: Type.Integer({ description: "How many of the calls failed." }),
  people: Type.Integer({
    description: "How many different people called. Don't add it up: people repeat across rows.",
  }),
});
export type DailyTotal = Static<typeof DailyTotal>;

/** What commands see of the usage events. */
export interface UsageLog {
  /**
   * Records a call. It returns at once and never throws, so recording can't slow or fail a
   * command: the log writes in the background and reports a failed write itself.
   */
  readonly record: (event: UsageEvent) => void;
  /** The apps the person opened since the instant, most recently opened first. */
  readonly opened: (
    person: string,
    since: string,
    command?: "app.get" | "hub.get",
    principalId?: string,
  ) => Promise<Opening[]>;
  /** The daily totals from one UTC day up to, but not including, another. */
  readonly totals: (from: string, before: string) => Promise<DailyTotal[]>;
  /** Successful analysis.run events for this person since the instant, for private pattern discovery. */
  readonly recentRefreshes?: (
    person: string,
    since: string,
    principalId?: string,
  ) => Promise<UsageEvent[]>;
  /** All successful usage events for this person since the instant, for private pattern discovery. */
  readonly recentActivity?: (
    person: string,
    since: string,
    principalId?: string,
  ) => Promise<UsageEvent[]>;
}

/** The command that opens an app. Recently opened apps are its rows. */
export const OPEN_COMMAND = "app.get";

/** How many days usage events keep their people's names (concept/privacy-and-retention.md). */
export const NAMED_DAYS = 90;
