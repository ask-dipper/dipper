// Records each conversation's runs in the usage ledger once the conversation is idle, whether or
// not anyone watches it. Records for one conversation run one after another, so each reads the
// rows the last one wrote; recordRun itself keeps records on one ledger, from any conversation,
// from overlapping, so a month's alerts fire once. When the agent opens it does the same for each conversation still
// marked unrecorded (conversations/usage-marks.ts), since a record still waiting when the last process stopped
// was never written, and a run the Harness resumed was never queued
// (concept/models-and-usage.md#the-usage-ledger).
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import {
  LiveDoc,
  ProviderDoc,
  type Conversation,
  type ConversationId,
  type Harness,
} from "@earendil-works/pi-durable";
import type { HostKeys } from "../models/live-settings.ts";
import { readUsage } from "./conversation.ts";
import {
  newUse,
  recordRun,
  type ConversationUsage,
  type Ended,
  type Spending,
  type Unbooked,
} from "./spending.ts";
import { recordAndClear } from "../conversations/usage-marks.ts";

const context = BACKGROUND_CONTEXT;

export interface RunRecorder {
  /**
   * Records what the ledger lacks of the conversation once it is idle: its next run, or what the
   * last process left, in the month of `at`, its last message. Returns at once.
   */
  readonly record: (conversation: Conversation, person: string, at?: Date) => void;
  /** What each conversation still waiting to be recorded used since its last record. */
  readonly unbooked: () => Promise<Unbooked[]>;
  /** Stops reporting failures, as the Harness closes under any record still waiting. */
  readonly close: () => void;
}

interface RecorderParts {
  readonly spending: Spending | undefined;
  readonly harness: Harness;
  readonly report: (error: unknown) => void;
  /** Whose key each request used. Undefined, all use counts as the host's. */
  readonly hostKeys: HostKeys | undefined;
  /** Conversations the last process left unrecorded. Whose key they used went with it. */
  readonly leftOver: ReadonlySet<string>;
}

/** The conversation's use, and whose key what it used since its last record ran on. */
interface Used {
  readonly usage: ConversationUsage | undefined;
  /** Whether any of a row's use ran on a host's key. */
  readonly onHost?: Ended["onHost"];
  /** Forgets what is now in the ledger. */
  readonly booked: () => void;
}

/** What a tool spent doesn't say on which model, so any use of a host's key makes it theirs. */
const rowsOn =
  (models: ReadonlySet<string>): NonNullable<Ended["onHost"]> =>
  (row) =>
    row.startsWith("tool:") ? models.size > 0 : models.has(row);

async function isIdle(harness: Harness, conversation: ConversationId): Promise<boolean> {
  const live = await harness.snapshot(LiveDoc, conversation, context);
  return live?.run === undefined && (live?.compactions ?? []).length === 0;
}

/**
 * Reads the use and the requests noted on a host's key. The order matters: a request made meanwhile
 * may count as the host's both now and with its own record, and is never missed. Its note is only
 * forgotten when nothing ran after the notes were read and before the use was.
 */
async function readUsed(
  { harness, hostKeys }: Pick<RecorderParts, "harness" | "hostKeys">,
  conversation: ConversationId,
  isLeftOver: boolean,
): Promise<Used> {
  if (hostKeys === undefined) {
    return { usage: await readUsage(harness, conversation), booked: () => undefined };
  }
  const { use, held } = hostKeys;
  const sessionOf = async () =>
    (await harness.snapshot(ProviderDoc, conversation, context))?.sessionId ?? "";
  const session = await sessionOf();
  const noted = use.marks(session);
  const idle = await isIdle(harness, conversation);
  const usage = await readUsage(harness, conversation);
  const models = new Set(use.marks(await sessionOf()).keys());
  if (isLeftOver) {
    const names = Object.keys(usage?.models ?? {});
    names
      .filter((name) => held(name.slice(0, name.indexOf("/"))))
      .forEach((name) => models.add(name));
  }
  return {
    usage,
    onHost: rowsOn(models),
    booked: () => {
      if (idle) {
        use.booked(session, noted);
      }
    },
  };
}

/** A record that waits for its conversation to be idle, or for the one before it. */
interface Waiting {
  readonly conversation: Conversation;
  readonly person: string;
  readonly at: Date | undefined;
  readonly done: Promise<void>;
}

/** What the conversation used that the ledger lacks, and the part of it on a host's key. */
async function unbookedOf(
  parts: RecorderParts & { readonly spending: Spending },
  { conversation, person, at }: Waiting,
  isLeftOver: boolean,
): Promise<Unbooked> {
  const { usage, onHost = () => true } = await readUsed(parts, conversation.id, isLeftOver);
  const rows = await newUse(parts.spending, { conversation: String(conversation.id), usage });
  const cost = (of: typeof rows) => of.reduce((sum, [, { costUsd }]) => sum + costUsd, 0);
  return {
    person,
    at,
    costUsd: cost(rows),
    hostUsd: cost(rows.filter(([row]) => onHost(row))),
  };
}

export function runRecorder(parts: RecorderParts): RunRecorder {
  const { spending, harness, report } = parts;
  const leftOver = new Set(parts.leftOver);
  const chains = new Map<string, Waiting>();
  let closed = false;
  const record = async (conversation: Conversation, person: string, at?: Date): Promise<void> => {
    await conversation.waitForIdle(context);
    const id = String(conversation.id);
    await recordAndClear(harness, id, async () => {
      const { usage, onHost, booked } = await readUsed(parts, conversation.id, leftOver.has(id));
      const ended = { conversation: id, person, usage, onHost };
      await recordRun(spending, at === undefined ? ended : { ...ended, at });
      booked();
      leftOver.delete(id);
    });
  };
  const queue = (conversation: Conversation, person: string, at?: Date): void => {
    if (spending === undefined) {
      return;
    }
    const key = String(conversation.id);
    const next: Promise<void> = (chains.get(key)?.done ?? Promise.resolve())
      .then(async () => record(conversation, person, at))
      .catch((error: unknown) => {
        // Once the agent closes, a record cut off is no loss: the conversation's next row
        // holds its use, since rows are read against what the ledger already has.
        if (!closed) {
          report(error);
        }
      })
      .finally(() => {
        if (chains.get(key)?.done === next) {
          chains.delete(key);
        }
      });
    chains.set(key, { conversation, person, at, done: next });
  };
  return {
    record: queue,
    unbooked: async () =>
      spending === undefined
        ? []
        : Promise.all(
            [...chains].map(async ([id, waiting]) =>
              unbookedOf({ ...parts, spending }, waiting, leftOver.has(id)),
            ),
          ),
    close: () => {
      closed = true;
    },
  };
}
