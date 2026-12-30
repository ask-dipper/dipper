// Store interfaces shared across commands, context wiring, and database adapters, kept free of
// database driver imports so command.ts and context.ts never depend on pg.
import type { BrandContextStore } from "./brand-context.ts";
import type { FluencyStore } from "./access/fluency.ts";
import type { DiscoveryStore } from "./discovery/store.ts";
import type { EventStore } from "./events/store.ts";
import type { NewsSent } from "./home/news-sent.ts";
import type { InboxStore } from "./inbox/store.ts";
import type { MemoryStore } from "./memory/store.ts";
import type { NoteStore } from "./notes/store.ts";
import type { CustomAppStateStore } from "./apps/custom/state-store.ts";
import type { FeedbackStore } from "./feedback/feedback.ts";
import type { HomeDeskStore } from "./home/desk-store.ts";
import type { HomeMirror } from "./home/mirror/store.ts";
import type { PulseStore } from "./home/pulse-store.ts";
import type { FunctionApprovalStore } from "./connections/approvals.ts";
import type { McpChoiceStore } from "./mcp/choices.ts";
import type { Keychain } from "./keychain/store.ts";
import type { RoutineStore } from "./routines/store.ts";
import type { PassStore } from "./schedule/pass-store.ts";
import type { WorkStore } from "./kernel/store.ts";
import type { OriginStore } from "./tasks/activity.ts";
import type { AuditStore } from "./usage/audit.ts";
import type { UsageLog } from "./usage/events.ts";
import type { UsageLedger } from "./usage/ledger.ts";

/** The stores commands reach through Context. */
export interface CommandStores {
  readonly audit?: AuditStore | undefined;
  readonly usage: UsageLog;
  /** Short-lived links to the request that started a chat turn or piece of work. */
  readonly origins: OriginStore;
  /** A person's Home layout, including their pins, metrics and date choices. */
  readonly homeDesks: HomeDeskStore;
  /** Each person's phone Pulse choices (concept/phone.md#pulse). */
  readonly pulse: PulseStore;
  /** Home's number tiles as Cube last answered them. Unset where the process keeps none. */
  readonly homeMirror?: HomeMirror | undefined;
  /** Each agent run's AI model use and cost (concept/models-and-usage.md#measuring-use). */
  readonly ledger: UsageLedger;
  readonly inbox: InboxStore;
  /** Each person's routines and their runs (concept/routines.md). */
  readonly routines: RoutineStore;
  /** When the scheduled passes last ran, and the leases they hold (concept/hosting.md). */
  readonly passes: PassStore;
  /** Work that waits, repeats or changes something, and its log (concept/work.md). */
  readonly work: WorkStore;
  /** Durable notes (concept/business-context.md#notes). Unset without the sign-in database. */
  readonly notes?: NoteStore | undefined;
  /** Who the brand is, in one text (concept/business-context.md#brand-context). */
  readonly brandContext: BrandContextStore;
  /** Structured business events and authority markers. Unset without the sign-in database. */
  readonly events?: EventStore | undefined;
  /** Independent personal consent switches and 90-day routine suggestions (#1155, #1154). */
  readonly discovery?: DiscoveryStore | undefined;
  /** Private, correctable, forgettable personal preferences (#1154). */
  readonly memory?: MemoryStore | undefined;
  /** How technical Dipper's words are with each person (concept/chat.md#how-technical-it-talks). */
  readonly fluency: FluencyStore;
  /** Each person's own settings for MCP servers' tools (concept/mcp-servers.md). */
  readonly mcpChoices: McpChoiceStore;
  /** Which functions each person lets change other tools unasked (concept/connections.md#making-changes). */
  readonly functionApprovals: FunctionApprovalStore;
  /** Custom app per-user preferences and shared operational tables (concept/custom-apps.md). */
  readonly customState?: CustomAppStateStore | undefined;
}

/** What a surface hands to commands and background processes. */
export interface Stores extends CommandStores {
  /** Ratings of the agent's answers (concept/chat.md#feedback). */
  readonly feedback: FeedbackStore;
  /** Sealed keys and sign-ins, which only what uses them opens: connections, MCP servers and the AI models. */
  readonly keychain: Keychain;
}

/** A surface's stores, with what the process that opened them does around commands. */
export interface OpenStores extends Stores {
  /** Which news people's Inboxes were sent (home/news-sent.ts). */
  readonly news: NewsSent;
  /** Runs the nightly rollup for this UTC day. */
  readonly rollUp: (today: string) => Promise<void>;
  /** Resolves once every call recorded so far is written, or reported as not written. */
  readonly settled: () => Promise<void>;
  /** Waits for those writes, then lets go of the database. */
  readonly close: () => Promise<void>;
}

/** Keeps only the command-facing stores, leaving out feedback, the keychain, and process lifecycle methods. */
export function commandStoresOf(stores: CommandStores & Partial<OpenStores>): CommandStores {
  const { feedback, keychain, news, rollUp, settled, close, ...rest } = stores;
  return rest;
}
