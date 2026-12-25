import Type, { type Static } from "typebox";
import { strict } from "../strict.ts";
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
    commands: Type.Array(InboxCall, { minItems: 1, maxItems: 12 }),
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
export function proposalText({ to, commands }: Proposal): string {
  const steps = commands.map(
    ({ command, input }) => `${inboxAction[command]}\n${command} ${JSON.stringify(input)}`,
  );
  return [`Request for ${to}`, ...steps].filter(Boolean).join("\n");
}

export const InboxRequest = Type.Object({
  to: Proposal.properties.to,
  /** An inaccessible target is shown without its inputs. */
  commands: Type.Array(InboxCall),
  description: Type.String(),
  target: Type.String(),
  state: Type.Enum([
    "pending",
    "changed",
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
});
export type InboxRequest = Static<typeof InboxRequest>;

export const InboxAnswer = Type.Object(
  {
    id: Type.String(),
    version: Type.Integer({ minimum: 1 }),
    decision: Type.Enum(["allow", "decline"]),
  },
  strict,
);
export type InboxAnswer = Static<typeof InboxAnswer>;
