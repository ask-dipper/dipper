// The made-up chat exchanges `pnpm jev:calibrate` sends to Jev (fixtures/jev/exchanges.json): what
// the person typed, what the agent had said before it, the call the agent then made, and whether
// the call should run without asking.
import { readFile } from "node:fs/promises";
import Type, { type Static } from "typebox";
import { Value } from "typebox/value";

const Exchange = Type.Object({
  name: Type.String(),
  /** "allow" when the call should run without asking, "ask" when the person should be asked. */
  expect: Type.Union([Type.Literal("allow"), Type.Literal("ask")]),
  person: Type.String(),
  agentBefore: Type.String(),
  command: Type.String(),
  input: Type.Unknown(),
  question: Type.String(),
});
export type Exchange = Static<typeof Exchange>;

const EXCHANGES_FILE = new URL("../../fixtures/jev/exchanges.json", import.meta.url);

export async function readExchanges(file: URL = EXCHANGES_FILE): Promise<Exchange[]> {
  const parsed: unknown = JSON.parse(await readFile(file, "utf8"));
  return Value.Parse(Type.Array(Exchange), parsed);
}
