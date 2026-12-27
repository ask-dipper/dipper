// A server's conversations that hold one chat, for tests of the commands without an agent.
import type { ConversationDetail } from "../chat/conversation-schema.ts";
import type { Conversations } from "../chat/conversations.ts";

const unexpected = (): never => {
  throw new Error("The test didn't expect this call.");
};

/** Conversations that only read this one, beside the calls the test gives. */
export const holding = (
  detail: ConversationDetail,
  parts: Partial<Conversations> = {},
): Conversations => ({
  offReason: () => undefined,
  get: async () => Promise.resolve(detail),
  list: unexpected,
  create: unexpected,
  send: unexpected,
  settled: unexpected,
  answer: unexpected,
  withdraw: unexpected,
  abort: unexpected,
  read: unexpected,
  remove: unexpected,
  invite: unexpected,
  removeMember: unexpected,
  leaveAll: unexpected,
  sharing: unexpected,
  sharingChanged: unexpected,
  setApproval: unexpected,
  image: unexpected,
  approvals: unexpected,
  seesImages: unexpected,
  ...parts,
});
