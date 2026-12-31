// What the process that runs the passes hands them: its config, its stores and what it can do.
import type { IntentSource } from "../ai-calls/preference-intent.ts";
import type { Context } from "../command.ts";
import type { Config } from "../config.ts";
import type { SendMail } from "../email.ts";
import type { NewsSent } from "../home/news-sent.ts";
import type { HomeMirror } from "../home/mirror/store.ts";
import type { ChatWork } from "../chat/approvals.ts";
import type { Connections } from "../connections/service.ts";
import type { McpServers } from "../mcp/service.ts";
import type { PassName } from "../schedule/passes.ts";
import type { CommandStores } from "../store-types.ts";

/** The stores the passes read and write. */
export interface ScheduleStores extends CommandStores {
  /** Which news people have been sent. */
  readonly news: NewsSent;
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
    Pick<Context, "routineRunner" | "summaryWriter" | "quickWriter" | "aiCatalog" | "conversations">
  >;
  /**
   * Reads what a person wrote for lasting choices. Unset everywhere: it needs a provider approved
   * for it and rules for how long the evidence is kept (ai-calls/preference-intent.ts).
   */
  readonly intent?: IntentSource | undefined;
  /** What the chat does of the writes people allow in it, once it is open. */
  readonly chat?: (() => ChatWork | undefined) | undefined;
  /** The outside APIs a routine's function can reach. Unset outside the web server. */
  readonly connections?: Connections | undefined;
  /** The MCP servers, which say who is signed in to each. Unset outside the web server. */
  readonly mcp?: McpServers | undefined;
  /** The Home mirror, which only the web server opens. */
  readonly homeMirror?: HomeMirror | undefined;
  /** Sends email. Unset, Postmark does, where the email settings are set. Tests pass a stand-in. */
  readonly mail?: SendMail | undefined;
}

export interface Setting {
  readonly config: Config;
  readonly stores: ScheduleStores;
  readonly services: ScheduleServices;
}
