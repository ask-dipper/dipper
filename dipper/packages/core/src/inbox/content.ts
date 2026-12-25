import Type, { type Static } from "typebox";
import { strict } from "../strict.ts";
import { Day } from "../loads/history.ts";

export const InboxAttachment = Type.Union([
  Type.Object(
    {
      kind: Type.Literal("link"),
      title: Type.String({ minLength: 1, maxLength: 160 }),
      url: Type.String({ maxLength: 2048 }),
    },
    strict,
  ),
  Type.Object(
    {
      kind: Type.Literal("file"),
      name: Type.String({ minLength: 1, maxLength: 180 }),
      text: Type.String({ maxLength: 100000 }),
    },
    strict,
  ),
  Type.Object(
    {
      kind: Type.Literal("chart"),
      title: Type.String({ minLength: 1, maxLength: 160 }),
      measure: Type.String({ minLength: 1 }),
      date: Type.String({ minLength: 1 }),
      from: Day,
      to: Day,
      granularity: Type.Enum(["day", "week", "month"]),
    },
    strict,
  ),
]);
export type InboxAttachment = Static<typeof InboxAttachment>;

export const InboxCall = Type.Object(
  {
    command: Type.Enum([
      "load.start",
      "load.history.start",
      "load.schedule",
      "pin.add",
      "pin.remove",
    ]),
    input: Type.Record(Type.String(), Type.Unknown()),
  },
  strict,
);
export type InboxCall = Static<typeof InboxCall>;

export const Proposal = Type.Object(
  {
    to: Type.String({ minLength: 1, description: "The one person who can answer." }),
    commands: Type.Optional(Type.Array(InboxCall, { minItems: 1, maxItems: 12 })),
    investigation: Type.Optional(Type.String({ pattern: "\\S", maxLength: 2000 })),
  },
  strict,
);
export type Proposal = Static<typeof Proposal>;

export const inboxAction: Readonly<Record<InboxCall["command"], string>> = {
  "load.start": "Start a load",
  "load.history.start": "Load past days",
  "load.schedule": "Change a load schedule",
  "pin.add": "Pin to Home",
  "pin.remove": "Unpin from Home",
};

/** A sender sees the proposed action and every argument. The recipient also sees
 * the resolved target and the current load plan after the server checks them. */
export function proposalText({ to, investigation, commands = [] }: Proposal): string {
  const steps = commands.map(
    ({ command, input }) => `${inboxAction[command]}\n${command} ${JSON.stringify(input)}`,
  );
  return [
    `Request for ${to}`,
    investigation !== undefined && `Start a private investigation\n${investigation}`,
    ...steps,
  ]
    .filter(Boolean)
    .join("\n");
}

export const InboxRequest = Type.Object({
  ...Proposal.properties,
  description: Type.String(),
  target: Type.String(),
  state: Type.Enum([
    "pending",
    "changed",
    "accepted",
    "declined",
    "allowed",
    "stopped",
    "stuck",
    "uncertain",
    "failed",
    "succeeded",
  ]),
  result: Type.Optional(Type.String()),
  /** The work that waits for the answer, for a request that asks for commands (concept/work.md). */
  run: Type.Optional(Type.String()),
  answeredAt: Type.Optional(Type.String()),
  investigationConversation: Type.Optional(Type.String()),
});
export type InboxRequest = Static<typeof InboxRequest>;

export const InboxAnswer = Type.Object(
  {
    id: Type.String(),
    message: Type.String(),
    version: Type.Integer({ minimum: 1 }),
    decision: Type.Enum(["allow", "decline", "accept"], {
      description:
        "Accept takes responsibility for a question personally. Allow starts a private investigation or runs the exact commands shown.",
    }),
  },
  strict,
);
export type InboxAnswer = Static<typeof InboxAnswer>;

export const InboxPeople = Type.Object({
  people: Type.Array(Type.Object({ email: Type.String(), handle: Type.String() })),
  groups: Type.Array(Type.String()),
});
export type InboxPeople = Static<typeof InboxPeople>;

export const InboxPermission = Type.Object({
  id: Type.String(),
  routine: Type.Optional(Type.String()),
  group: Type.Optional(Type.String()),
  people: Type.Array(Type.String()),
});
export type InboxPermission = Static<typeof InboxPermission>;

export const InboxGrant = Type.Object(
  {
    routine: Type.Optional(Type.String()),
    group: Type.Optional(Type.String()),
    people: Type.Optional(Type.Array(Type.String(), { minItems: 1 })),
  },
  strict,
);
export type InboxGrant = Static<typeof InboxGrant>;
