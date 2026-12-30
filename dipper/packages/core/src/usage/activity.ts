// Trusted request metadata carried by the executor, never part of a command's input.
import Type, { type Static } from "typebox";
import { SubjectId, SubjectRef } from "../repo/subject.ts";

/**
 * `trigger` is what started the whole request, and `executor` is who ran this part of it. So a
 * person asked for this very call only when the trigger is human, the caller ran it, and it has no
 * parent. An agent's call in the same turn is human too, but the agent ran it, even if its link
 * to the message was lost.
 */
export const Origin = Type.Object({
  rootId: Type.String(),
  trigger: Type.Enum(["human", "schedule", "unknown", "system"]),
  executor: Type.Enum(["caller", "agent", "worker", "scheduler", "sandbox", "system"]),
  initiator: Type.Union([Type.String(), Type.Null()]),
  parentId: Type.Optional(Type.String()),
  workId: Type.Optional(Type.String()),
});

export type ActivityOrigin = Readonly<Static<typeof Origin>>;

/** Executors can identify a handoff without reading usage. Only the command boundary
 * resolves this temporary lookup key, and the key never goes into an attempt. */
export type PendingOrigin = ActivityOrigin & { readonly linkKey?: string };

/** Start a new occurrence at a trusted entry point, or carry an existing occurrence across a handoff. */
export function activityOrigin(
  input: Omit<ActivityOrigin, "rootId"> & { readonly rootId?: string },
): ActivityOrigin {
  const { rootId, trigger, executor, initiator, parentId, workId } = input;
  return {
    rootId: rootId ?? globalThis.crypto.randomUUID(),
    trigger,
    executor,
    initiator,
    ...(parentId !== undefined && { parentId }),
    ...(workId !== undefined && { workId }),
  };
}

/** One attempt. Its effective principal is the usage event's person, not necessarily its initiator. */
export const Activity = Type.Object(
  {
    ...Origin.properties,
    attemptId: Type.String(),
    /** The agent could verify this was a private chat, with no routine. No chat ID is kept. */
    privateChat: Type.Optional(Type.Literal(true)),
    principalId: Type.Optional(SubjectId),
    subject: Type.Optional(SubjectRef),
    revision: Type.Optional(Type.String()),
    variant: Type.Optional(Type.Enum(["published", "step", "draft", "draftStep"])),
    reason: Type.Optional(Type.String({ maxLength: 32, pattern: "^[a-z_]+$" })),
  },
  { additionalProperties: false },
);
export type Activity = Static<typeof Activity>;

/** Supplied by the owner after checking the target, never by a surface. */
export interface ActivityTarget {
  readonly subject?: Activity["subject"];
  readonly revision?: string | undefined;
  readonly variant?: Activity["variant"];
}
