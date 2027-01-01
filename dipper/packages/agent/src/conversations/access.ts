// Who may read and write a conversation (concept/chat.md#shared-chats): its owner, and the people
// they invited while the workspace allows shared chats. Every way in asks here, each time, so
// someone who is removed has lost it by their next call. The old chat of a routine the workspace
// once owned has the routine as its owner, so only those invited to it still read it.
import { CommandError, personKey } from "@dipper/core";
import type { ConversationInfo } from "./docs.ts";

/** What of the workspace a shared chat depends on, read each time, since an admin can change it. */
export interface Workspace {
  /** Whether the workspace allows shared chats. */
  readonly sharing: () => Promise<boolean>;
  /** Whether access.yaml lists the person. */
  readonly lists: (email: string) => Promise<boolean>;
  /** Which of the people access.yaml doesn't list, read once for all of them. */
  readonly lacks: (emails: readonly string[]) => Promise<string[]>;
  /** The name the person goes by, once they have one. */
  readonly nameOf: (email: string) => Promise<string | undefined>;
}

/** Everyone in the conversation, whatever the workspace allows now. */
export const peopleIn = ({ owner, ownerLeft, members = {} }: ConversationInfo): string[] =>
  ownerLeft === true ? Object.keys(members) : [owner, ...Object.keys(members)];

export const isMember = ({ members = {} }: ConversationInfo, person: string): boolean =>
  Object.hasOwn(members, person);

/** Whether the chat is this person's to run. */
export const runsChat = (
  { owner, ownerLeft }: Pick<ConversationInfo, "owner" | "ownerLeft">,
  email: string,
): boolean => ownerLeft !== true && owner === personKey(email);

/**
 * Whether the person may read the conversation now. An open stream asks this too, so in a shared
 * chat it ends for someone who left the workspace.
 */
export async function mayRead(
  workspace: Workspace,
  info: ConversationInfo | undefined,
  email: string,
): Promise<boolean> {
  const person = personKey(email);
  if (info === undefined || info.owner === "") {
    return false;
  }
  if (info.owner === person) {
    // Nobody but the owner adds to a chat that was never shared, unless the old owner left.
    return info.ownerLeft !== true && (info.shared !== true || workspace.lists(person));
  }
  return isMember(info, person) && (await workspace.sharing()) && workspace.lists(person);
}

/**
 * Whether the person may write there too. Once the owner has left the workspace nobody answers for
 * what it shares, so the people still in it can only read.
 */
export async function mayWrite(
  workspace: Workspace,
  info: ConversationInfo | undefined,
  email: string,
): Promise<boolean> {
  if (info === undefined || info.ownerLeft === true || !(await mayRead(workspace, info, email))) {
    return false;
  }
  return info.owner === personKey(email) || workspace.lists(info.owner);
}

/** Someone tried to write in a chat whose owner has left. */
export class ReadOnly extends CommandError {
  constructor() {
    super(
      "forbidden",
      "The person who owned this chat left the workspace, so it can only be read now.",
    );
    this.name = "ReadOnly";
  }
}

/** Someone tried what only the owner of the chat does. */
export class OwnerOnly extends CommandError {
  constructor(what: string) {
    super("forbidden", `Only the owner of this chat can ${what}.`);
    this.name = "OwnerOnly";
  }
}
