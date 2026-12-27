import { randomUUID } from "node:crypto";
import { personKey, type Approvals, type SubmissionLink } from "@dipper/core";
import type { Models } from "@earendil-works/pi-ai";
import type { Conversation, ModelRef } from "@earendil-works/pi-durable";
import { checkFiles, type CheckedFile } from "../attachments/csv-files.ts";
import { checkImages } from "../attachments/images.ts";
import {
  ownConversation,
  writableConversation,
  type Store,
} from "../conversations/conversations.ts";
import { waitedMessage, type RoutingRecord, type WaitingMessage } from "../conversations/docs.ts";
import { waitingIn, type Floor } from "../conversations/floor.ts";
import {
  alreadySent,
  sendMessage,
  type Message,
  type Outgoing,
} from "../conversations/messages.ts";
import { withSkill } from "../conversations/skill-run.ts";
import { resetThinking } from "../conversations/thinking.ts";
import { readsImages, type CurrentModels } from "../models/current.ts";
import type { ModelKeeper } from "../models/keep-model.ts";
import type { LiveSettings } from "../models/live-settings.ts";
import { applyTurnOneRouting, awaitsRouting } from "../models/router.ts";
import type { Runtime } from "../runtime.ts";
import { checkLimits, hostUsedUp, type Spending } from "../usage/spending.ts";

export type Send = (
  email: string,
  id: string,
  message: Message,
  approvals?: Approvals,
  onSubmit?: SubmissionLink,
) => Promise<void>;

export interface ChatModels {
  readonly spending: Spending | undefined;
  readonly models: Models;
  readonly live: LiveSettings;
  readonly keeper: ModelKeeper;
  readonly current: () => CurrentModels;
  readonly routingByConversation: Map<string, RoutingRecord>;
}

export interface Sender {
  readonly store: Store;
  readonly runtime: Runtime;
  readonly accounts: ChatModels;
  readonly beforeRun: (id: string) => Promise<void>;
  readonly afterRun: (email: string, id: string) => Promise<void>;
  readonly floor: Pick<Floor, "takeOrWait">;
  /** By the ID of a message that waits, what it was sent with. */
  readonly links: Map<string, Link>;
}

interface Incoming {
  readonly email: string;
  readonly id: string;
  readonly message: Message;
}

async function fastCanAnswer(
  { live, models, spending }: ChatModels,
  fast: ModelRef,
  { images = [] }: Message,
): Promise<boolean> {
  return (
    !(await hostUsedUp(spending, fast)) &&
    (await live.ready(fast)) &&
    (images.length === 0 || readsImages(models, fast))
  );
}

/** A first message can still run on the fast model when only the regular one's key is used up. */
async function modelForMessage(
  { store, accounts }: Sender,
  conversation: Conversation,
  message: Message,
): Promise<{ model: ModelRef | undefined; onlyFast: boolean }> {
  const model = await accounts.keeper.next(conversation);
  const fast = accounts.current().router?.fast;
  const onlyFast =
    model !== undefined &&
    fast !== undefined &&
    (await hostUsedUp(accounts.spending, model)) &&
    (await fastCanAnswer(accounts, fast, message)) &&
    (await awaitsRouting(store.harness, conversation));
  return { model: onlyFast ? fast : model, onlyFast };
}

async function prepareTurn(
  { store, runtime, accounts }: Sender,
  { email, id, message }: Incoming & { readonly message: Outgoing },
  onlyFast: boolean,
): Promise<void> {
  const conversation = await ownConversation(store, email, id);
  const { requestedThinking, router } = accounts.current();
  await resetThinking(store.harness, conversation, accounts.models, requestedThinking);
  if (router === undefined) {
    return;
  }
  const person = await runtime.backend.contextOf(email);
  const hasImages = (message.images?.length ?? 0) > 0;
  const hasAttachments = hasImages || (message.files ?? message.shownFiles ?? []).length > 0;
  const record = await applyTurnOneRouting(
    store.harness,
    conversation,
    accounts.models,
    requestedThinking.fast,
    {
      ...router,
      fastUsedUp: async () => hostUsedUp(accounts.spending, router.fast),
      onlyFast,
    },
    { text: message.text, hasAttachments, hasImages, role: person.person.role },
  );
  accounts.routingByConversation.set(id, record);
}

async function outgoing(
  { store, runtime }: Sender,
  { email, id, message }: Incoming,
  files: readonly CheckedFile[],
): Promise<Outgoing> {
  const prompt = await withSkill(runtime, email, message.text);
  if (files.length === 0) {
    return { ...message, prompt };
  }
  const conversation = String((await ownConversation(store, email, id)).id);
  const attached = await runtime.backend.keepFiles(email, conversation, files);
  const shownFiles = files.map(({ name, bytes }) => ({ name, bytes }));
  return { ...message, prompt, attached, shownFiles };
}

/** Share an in-flight send until Pi can recognize its request ID durably. */
function shareRetries(send: Send): Send {
  const sending = new Map<string, Promise<string | undefined>>();
  return async (email, id, message, approvals, onSubmit) => {
    if (message.requestId === undefined) {
      return send(email, id, message, approvals, onSubmit);
    }
    const key = JSON.stringify([email, id, message.requestId]);
    const pending = sending.get(key);
    if (pending !== undefined) {
      const earlier = await pending;
      if (earlier !== undefined) {
        await onSubmit?.(earlier, "retry");
      }
      return;
    }
    let admitted: string | undefined;
    const sent = send(email, id, message, approvals, async (submission, mode) => {
      admitted = submission;
      await onSubmit?.(submission, mode);
    }).then(() => admitted);
    sending.set(key, sent);
    try {
      await sent;
    } finally {
      sending.delete(key);
    }
  };
}

/** A message that waited its turn, once it comes: everything is checked again as things are now. */
export function waitedSender(sender: Sender) {
  return async (conversation: Conversation, waiting: WaitingMessage): Promise<void> => {
    const { by } = waiting;
    const message = waitedMessage(waiting);
    if (message === undefined || (await alreadySent(conversation, message.requestId))) {
      return;
    }
    const { store, accounts } = sender;
    const { model, onlyFast } = await modelForMessage(sender, conversation, message);
    checkImages(message.images ?? [], readsImages(accounts.models, model ?? store.model));
    await checkLimits(accounts.spending, by, model);
    const link = sender.links.get(message.requestId);
    sender.links.delete(message.requestId);
    await startTurn(sender, { email: by, id: String(conversation.id), message }, onlyFast, link);
  };
}

/** What a message was sent with that can't be stored: lost on a restart, and only a trace. */
interface Link {
  readonly approvals?: Approvals | undefined;
  readonly onSubmit?: SubmissionLink | undefined;
}

async function startTurn(
  sender: Sender,
  incoming: Incoming & { readonly message: Outgoing },
  onlyFast: boolean,
  { approvals, onSubmit }: Link = {},
): Promise<void> {
  const { email, id, message } = incoming;
  await sender.beforeRun(id);
  await prepareTurn(sender, incoming, onlyFast);
  await sendMessage(sender.store, email, id, message, approvals, onSubmit);
  await sender.afterRun(email, id);
}

export function chatSender(sender: Sender): Send {
  const { store, accounts, floor, links } = sender;
  return shareRetries(async (email, id, message, approvals, onSubmit) => {
    const conversation = await writableConversation(store, email, id);
    const { requestId = randomUUID() } = message;
    if (
      (await waitingIn(store, conversation)).some((each) => each.id === requestId) ||
      (await alreadySent(conversation, requestId, onSubmit))
    ) {
      return;
    }
    const { model, onlyFast } = await modelForMessage(sender, conversation, message);
    checkImages(message.images ?? [], readsImages(accounts.models, model ?? store.model));
    const checked = checkFiles(message.files ?? []);
    await checkLimits(accounts.spending, email, model);
    const sending = await outgoing(sender, { email, id, message }, checked);
    const waiting = {
      id: requestId,
      by: personKey(email),
      at: store.now().toISOString(),
      message: JSON.stringify({ ...sending, files: undefined, requestId }),
    };
    links.set(requestId, { approvals, onSubmit });
    await floor.takeOrWait(conversation, waiting, async () => {
      links.delete(requestId);
      await startTurn(sender, { email, id, message: sending }, onlyFast, { approvals, onSubmit });
    });
  });
}
