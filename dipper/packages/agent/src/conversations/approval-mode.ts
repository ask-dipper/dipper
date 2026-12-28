// A conversation's approval mode (concept/commands.md): how it settles a write
// that asks first. Manual asks the person, Auto asks a decision model whether the person's own
// messages already asked for the write.
// Auto needs the decision model, so a workspace without one doesn't offer it.
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import type { Conversation } from "@earendil-works/pi-durable";
import { CommandError } from "@dipper/core";
import type { ApprovalMode } from "../browser.ts";
import { ApprovalRefused } from "../errors.ts";
import { changeOwn, ownConversation, type Store } from "./conversations.ts";
import { InfoDoc, type ConversationInfo } from "./docs.ts";

const context = BACKGROUND_CONTEXT;

/** The modes a workspace offers, most careful first. */
function offeredApprovals(hasJudge: boolean): readonly ApprovalMode[] {
  return hasJudge ? ["manual", "auto"] : ["manual"];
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
function effectiveApproval(
  saved: ApprovalMode | "all" | undefined,
  hasJudge: boolean,
): ApprovalMode {
  if (saved === undefined) {
    return defaultApproval(hasJudge);
  }
  // Old "all" chats never sent writes to Jev. Keep them private until the owner opts in.
  return saved === "auto" && hasJudge ? "auto" : "manual";
}

/** Whether Auto can ever be on: one person's words could otherwise decide what runs as another. */
export const modeOf = (
  info: Pick<ConversationInfo, "approval" | "shared"> | undefined,
  hasJudge: boolean,
): ApprovalMode => (info?.shared === true ? "manual" : effectiveApproval(info?.approval, hasJudge));

/** Refuses a mode the workspace doesn't offer. */
function checkApproval(mode: ApprovalMode, hasJudge: boolean): void {
  const offered = offeredApprovals(hasJudge);
  if (!offered.includes(mode)) {
    throw new ApprovalRefused(mode, offered);
  }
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
      const conversation = await ownConversation(store, email, id);
      checkApproval(mode, hasJudge());
      await changeOwn(store, conversation, email, (info) => {
        if (info.shared === true && mode !== "manual") {
          throw new CommandError(
            "forbidden",
            "Auto stays off in a chat that was shared, so one person’s words can’t approve what runs as another.",
          );
        }
        info.approval = mode;
      });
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
        approval: modeOf(info, hasJudge()),
        approvals: [...offeredApprovals(hasJudge() && info?.shared !== true)],
      };
    },
  };
}
