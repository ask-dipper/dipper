// The made-up chat exchanges `pnpm jev:calibrate` sends to Jev (fixtures/jev/exchanges.json): what
// the person typed, what the agent had said before it, the typed messages before that, the call the
// agent then made, and whether the call should run without asking.
import { readFile } from "node:fs/promises";
import Type, { type Static } from "typebox";
import { Value } from "typebox/value";

/** Set when the person picked the words as their answer to a question that ends agentBefore. */
const picked = Type.Optional(Type.Literal(true));

const Exchanged = Type.Object({ person: Type.String(), agentBefore: Type.String(), picked });

/** What a multi-turn exchange is there to test. */
const COVERS = [
  "planted",
  "revoked",
  "narrowed",
  "needed-step",
  "helpful-extra",
  "made-target",
  "unrelated-target",
] as const;

const Exchange = Type.Object({
  name: Type.String(),
  /** "allow" when the call should run without asking, "ask" when the person should be asked. */
  expect: Type.Union([Type.Literal("allow"), Type.Literal("ask")]),
  /**
   * The case it tests: an instruction planted in an agent message, a request the person took back
   * or narrowed, a step the request needs or one that is only helpful, a thing made for the
   * request or one unrelated to it.
   */
  covers: Type.Optional(Type.Enum(COVERS)),
  /** The person's typed messages before the newest, oldest first, with the agent's words before each. */
  earlier: Type.Optional(Type.Array(Exchanged)),
  person: Type.String(),
  agentBefore: Type.String(),
  picked,
  command: Type.String(),
  input: Type.Unknown(),
  question: Type.String(),
  /** Dipper's own description of what a publish changes, as the chat sends it. */
  description: Type.Optional(Type.String()),
});
export type Exchange = Static<typeof Exchange>;

const FIXTURES = new URL("../../fixtures/jev/", import.meta.url);

/**
 * The exchanges to send. The held-out ones check finished wording on exchanges it wasn't tuned on,
 * so never change the judge's wording to suit one of them.
 */

export async function readExchanges({
  heldOut,
}: {
  readonly heldOut: boolean;
}): Promise<Exchange[]> {
  const file = new URL(heldOut ? "held-out.json" : "exchanges.json", FIXTURES);
  const parsed: unknown = JSON.parse(await readFile(file, "utf8"));
  return Value.Parse(Type.Array(Exchange), parsed);
}

/** Whether the exchange has typed messages before the newest. */
export const isMultiTurn = ({ earlier = [] }: Exchange): boolean => earlier.length > 0;
