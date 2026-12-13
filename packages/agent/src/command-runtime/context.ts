// Keep only Context IDs, versions and statuses in the private run log.
// Successful reads are resolved again for this turn in hooks/context-history.ts.
import { commands, type Envelope } from "@dipper/core";
import Type from "typebox";
import { Value } from "typebox/value";

export function contextCommand(name: string): boolean {
  return /^(?:note|suggestion|working)\./u.test(name);
}

const transient = new Set(
  commands
    .filter((c) => contextCommand(c.name) && c.effects === "read" && !c.name.startsWith("working."))
    .map((c) => c.name),
);

export const contextRead = (name: string): boolean => transient.has(name);
const Receipt = Type.Object({
  id: Type.String(),
  version: Type.Optional(Type.Number()),
  status: Type.Optional(Type.String()),
});

function receipt(value: unknown) {
  if (!Value.Check(Receipt, value)) {
    return { done: true };
  }
  const { id, version, status } = value;
  return { id, version, status };
}

export function contextReceipt(name: string, envelope: Envelope): Envelope {
  if (!envelope.ok || !contextCommand(name) || name === "note.wording") {
    return envelope;
  }
  return { ...envelope, result: receipt(envelope.result) };
}
