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
      "skill.publish",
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
  "skill.publish": "Publish a skill",
};

/** What one call does, in words, such as "Switch off a load schedule". */
export const actionOf = ({ command, input }: InboxCall): string =>
  command === "load.schedule" && typeof input["on"] === "boolean"
    ? `Switch ${input["on"] ? "on" : "off"} a load schedule`
    : inboxAction[command];

/** What each action would touch, as the sender's question says it: "Start a load: orders". */
export const proposedActions = (commands: readonly InboxCall[]): string[] =>
  commands.map((call) => {
    const { input } = call;
    const on = [input["load"], input["app"], input["hub"], input["skill"]].find(
      (each) => typeof each === "string",
    );
    return typeof on === "string" ? `${actionOf(call)}: ${on}` : actionOf(call);
  });

export const InboxRequest = Type.Object({
  to: Proposal.properties.to,
  /** An inaccessible target is shown without its inputs. */
  commands: Type.Array(InboxCall),
  /** What each action does and to what, in Dipper's own plain words. */
  description: Type.String(),
  /** The exact calls. */
  details: Type.Optional(Type.String()),
  /** A fast AI model's short account of it, only to help the reader. */
  summary: Type.Optional(Type.String()),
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
    value: Type.Optional(
      Type.String({
        minLength: 1,
        maxLength: 500,
        description: "For a suggested preference, your own words to save in place of Dipper's.",
      }),
    ),
  },
  strict,
);
export type InboxAnswer = Static<typeof InboxAnswer>;
