// Usage events (concept/measurement.md#usage-events): one row per command call, with what ran and
// never what was said. The stack's Postgres keeps them, and whoever starts a surface hands its
// log to commands, as with tokens.
import Type, { type Static } from "typebox";

/**
 * One command call. These fields are all a log ever receives, so it can't hold a command's
 * arguments, its result, or the text of a question.
 */
export interface UsageEvent {
  /** When the call started, as an ISO 8601 instant. */
  readonly at: string;
  /** The command's name, such as query.run. */
  readonly command: string;
  /** The caller's email, in lowercase. */
  readonly person: string;
  readonly surface: "cli" | "mcp" | "web" | "chat" | "sandbox";
  /** The app the call touched, when its input named one and the call worked. */
  readonly app: string | null;
  /** How long the call took, in milliseconds. */
  readonly ms: number;
  /** Whether the command worked. */
  readonly ok: boolean;
}

/** An app the person opened, with the last time they did. */
export const RecentApp = Type.Object({
  id: Type.String(),
  /** The last time the person opened the app, as an ISO 8601 instant. */
  openedAt: Type.String(),
});
export type RecentApp = Static<typeof RecentApp>;

/** What commands see of the usage events. */
export interface UsageLog {
  /**
   * Records a call. It returns at once and never throws, so recording can't slow or fail a
   * command: the log writes in the background and reports a failed write itself.
   */
  readonly record: (event: UsageEvent) => void;
  /** The apps the person opened since the instant, most recently opened first. */
  readonly opened: (person: string, since: string) => Promise<RecentApp[]>;
}

/** The command that opens an app. Recently opened apps are its rows. */
export const OPEN_COMMAND = "app.get";

/** How many days usage events keep their people's names (concept/privacy-and-retention.md). */
export const NAMED_DAYS = 90;
