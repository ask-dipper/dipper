import type { SubmissionLink } from "@dipper/core";
import type { Models } from "@earendil-works/pi-ai";
import type { Conversation, ModelRef } from "@earendil-works/pi-durable";
import { checkFiles, type CheckedFile } from "../attachments/csv-files.ts";
import { checkImages } from "../attachments/images.ts";
import { ownConversation, startTurnIn, type Store } from "../conversations/conversations.ts";
import type { RoutingRecord } from "../conversations/docs.ts";
import { ConversationNotFound } from "../errors.ts";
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
  const hasAttachments = hasImages || (message.files ?? []).length > 0;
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
  return async (email, id, message, onSubmit) => {
    if (message.requestId === undefined) {
      return send(email, id, message, onSubmit);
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
    const sent = send(email, id, message, async (submission, mode) => {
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

export function chatSender(sender: Sender): Send {
  const { store, accounts } = sender;
  return shareRetries(async (email, id, message, onSubmit) => {
    const conversation = await ownConversation(store, email, id);
    const { requestId } = message;
    if (requestId !== undefined && (await alreadySent(conversation, requestId, onSubmit))) {
      return;
    }
    const { model, onlyFast } = await modelForMessage(sender, conversation, message);
    checkImages(message.images ?? [], readsImages(accounts.models, model ?? store.model));
    const checked = checkFiles(message.files ?? []);
    await checkLimits(accounts.spending, email, model);
    const sending = await outgoing(sender, { email, id, message }, checked);
    const started = await startTurnIn(store, email, conversation, async () => {
      await sender.beforeRun(id);
      await prepareTurn(sender, { email, id, message: sending }, onlyFast);
      await sendMessage(store, email, id, sending, onSubmit);
      await sender.afterRun(email, id);
    });
    if (!started) {
      throw new ConversationNotFound(id);
    }
  });
}
