// A conversation's approval mode (concept/commands.md): how it settles a write
// that asks first. Manual asks the person, Auto asks a decision model whether the person's own
// messages already asked for the write, and Approve all runs every write that may run unasked.
// Auto needs the decision model, so a workspace without one doesn't offer it.
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import type { Conversation } from "@earendil-works/pi-durable";
import type { ApprovalMode } from "../browser.ts";
import { ApprovalRefused } from "../errors.ts";
import { ConversationNotFound, findConversation, personKey, type Store } from "./conversations.ts";
import { InfoDoc } from "./docs.ts";

export { ApprovalRefused };

const context = BACKGROUND_CONTEXT;

/** The modes a workspace offers, most careful first. */
function offeredApprovals(hasJudge: boolean): readonly ApprovalMode[] {
  return hasJudge ? ["manual", "auto", "all"] : ["manual", "all"];
}

/** The mode a new conversation starts in. */
export function defaultApproval(hasJudge: boolean): ApprovalMode {
  return hasJudge ? "auto" : "manual";
}

/**
 * The mode in force. A conversation from before modes has none saved and keeps what it had: Auto
 * with a decision model, Manual without. A saved Auto is Manual while there is no decision model,
 * and Auto again once there is one.
 */
export function effectiveApproval(
  saved: ApprovalMode | undefined,
  hasJudge: boolean,
): ApprovalMode {
  if (saved === undefined) {
    return defaultApproval(hasJudge);
  }
  return saved === "auto" && !hasJudge ? "manual" : saved;
}

/** Refuses a mode the workspace doesn't offer. */
function checkApproval(mode: ApprovalMode, hasJudge: boolean): void {
  const offered = offeredApprovals(hasJudge);
  if (!offered.includes(mode)) {
    throw new ApprovalRefused(mode, offered);
  }
}

async function saveApproval(
  conversation: Conversation,
  email: string,
  mode: ApprovalMode,
): Promise<void> {
  await conversation.commit(async (tx) => {
    const info = await tx.doc(InfoDoc, conversation.id);
    if (info.owner !== personKey(email)) {
      throw new ConversationNotFound(String(conversation.id));
    }
    info.approval = mode;
  }, context);
}

export interface ApprovalConversations {
  /** The modes the person can choose, with the one a new conversation starts in. */
  readonly approvals: () => { readonly default: ApprovalMode; readonly modes: ApprovalMode[] };
  /** Changes a conversation's mode. Throws ApprovalRefused for a mode the workspace doesn't offer. */
  readonly setApproval: (email: string, id: string, mode: ApprovalMode) => Promise<void>;
  /** A new conversation's options, refused when they ask for a mode the workspace doesn't offer. */
  readonly checked: <T extends { readonly approval?: ApprovalMode | undefined }>(options: T) => T;
  /** The mode in force in a conversation, and the modes it can have. */
  readonly setting: (
    conversation: Conversation,
  ) => Promise<{ readonly approval: ApprovalMode; readonly approvals: ApprovalMode[] }>;
}

export function approvalConversations(
  store: Store,
  hasJudge: () => boolean,
): ApprovalConversations {
  return {
    approvals: () => ({
      default: defaultApproval(hasJudge()),
      modes: [...offeredApprovals(hasJudge())],
    }),
    setApproval: async (email, id, mode) => {
      const conversation = await findConversation(store, email, id);
      if (conversation === undefined) {
        throw new ConversationNotFound(id);
      }
      checkApproval(mode, hasJudge());
      await saveApproval(conversation, email, mode);
    },
    checked: (options) => {
      if (options.approval !== undefined) {
        checkApproval(options.approval, hasJudge());
      }
      return options;
    },
    setting: async (conversation) => {
      const info = await store.harness.snapshot(InfoDoc, conversation.id, context);
      return {
        approval: effectiveApproval(info?.approval, hasJudge()),
        approvals: [...offeredApprovals(hasJudge())],
      };
    },
  };
}
