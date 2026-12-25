// Store interfaces shared across commands, context wiring, and database adapters, kept free of
// database driver imports so command.ts and context.ts never depend on pg.
import type { InboxStore } from "./inbox/store.ts";
import type { AlertStore } from "./alerts/store.ts";
import type { CustomAppStateStore } from "./apps/custom/state-store.ts";
import type { FeedbackStore } from "./feedback/feedback.ts";
import type { HomeDeskStore } from "./home/desk-store.ts";
import type { HomeMirror } from "./home/mirror/store.ts";
import type { HomeOfferStore } from "./home/offer-store.ts";
import type { McpChoiceStore } from "./mcp/choices.ts";
import type { McpVault } from "./mcp/vault.ts";
import type { RoutineStore } from "./routines/store.ts";
import type { PassStore } from "./schedule/pass-store.ts";
import type { WorkStore } from "./kernel/store.ts";
import type { OrderStore } from "./orders/store.ts";
import type { UsageLog } from "./usage/events.ts";
import type { UsageLedger } from "./usage/ledger.ts";

/** The stores commands reach through Context. */
export interface CommandStores {
  readonly usage: UsageLog;
  /** A person's Home layout, including their pins, metrics and date choices. */
  readonly homeDesks: HomeDeskStore;
  /** What each person did with Home's things to do (concept/interface.md#things-to-do). */
  readonly homeOffers: HomeOfferStore;
  /** Home's number tiles as Cube last answered them. Unset where the process keeps none. */
  readonly homeMirror?: HomeMirror | undefined;
  /** Each agent run's AI model use and cost (concept/models-and-usage.md#measuring-use). */
  readonly ledger: UsageLedger;
  /** Each person's alerts and their runs (concept/alerts.md). */
  readonly alerts: AlertStore;
  readonly inbox: InboxStore;
  /** Each person's routines and their runs (concept/routines.md). */
  readonly routines: RoutineStore;
  /** When the scheduled passes last ran, and the leases they hold (concept/hosting.md). */
  readonly passes: PassStore;
  /** Work that waits, repeats or changes something, and its log (concept/work.md). */
  readonly work: WorkStore;
  /** Orders to suppliers, with every version of each (concept/reordering.md). */
  readonly orders: OrderStore;
  /** Each person's own settings for MCP servers' tools (concept/mcp-servers.md). */
  readonly mcpChoices: McpChoiceStore;
  /** Custom app per-user preferences and shared operational tables (concept/custom-apps.md). */
  readonly customState?: CustomAppStateStore | undefined;
}

/** What a surface hands to commands and background processes. */
export interface Stores extends CommandStores {
  /** Ratings of the agent's answers (concept/chat.md#feedback). */
  readonly feedback: FeedbackStore;
  /** Sealed keys and sign-ins for MCP servers, which only the MCP service opens. */
  readonly mcpVault: McpVault;
}

/** A surface's stores, with what the process that opened them does around commands. */
export interface OpenStores extends Stores {
  /** Runs the nightly rollup for this UTC day. */
  readonly rollUp: (today: string) => Promise<void>;
  /** Resolves once every call recorded so far is written, or reported as not written. */
  readonly settled: () => Promise<void>;
  /** Waits for those writes, then lets go of the database. */
  readonly close: () => Promise<void>;
}

/** Keeps only the command-facing stores, leaving out feedback, the MCP vault, and process lifecycle methods. */
export function commandStoresOf(stores: CommandStores & Partial<OpenStores>): CommandStores {
  const { feedback, mcpVault, rollUp, settled, close, ...rest } = stores;
  return rest;
}
