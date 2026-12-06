// Parts of the app spec that later build steps add. Naming them gives a clearer answer than the
// schema errors they would otherwise cause.
import Type from "typebox";
import { Value } from "typebox/value";
import { listed } from "../listed.ts";
import { COMPONENT_TYPES } from "@dipper/contracts";

const Entries = Type.Record(Type.String(), Type.Unknown());
const Sourced = Type.Object({ source: Type.String() });
const TableInput = Type.Object({ type: Type.Literal("table") });
const CustomComponent = Type.Object({ type: Type.Literal("custom") });
/** The sources Dipper runs. Provisional and MCP datasets come later. */
const SOURCES = new Set(["cube", "derived"]);
const KINDS = listed(COMPONENT_TYPES, "or");
const Parts = Type.Object({
  inputs: Type.Optional(Entries),
  datasets: Type.Optional(Entries),
  layout: Type.Optional(Type.Unknown()),
});

export function unsupportedParts(value: unknown): string[] {
  if (!Value.Check(Parts, value)) {
    return [];
  }
  const inputs = Object.entries(value.inputs ?? {})
    .filter(([, input]) => Value.Check(TableInput, input))
    .map(([name]) => `Input ${name} is a table, which Dipper doesn't support yet.`);
  const datasets = Object.entries(value.datasets ?? {}).flatMap(([name, dataset]) =>
    Value.Check(Sourced, dataset) && !SOURCES.has(dataset.source)
      ? [`Dataset ${name} uses source: ${dataset.source}, which Dipper doesn't support yet.`]
      : [],
  );
  const custom = hasCustom(value.layout)
    ? [`Custom components aren't supported yet. Use ${KINDS}.`]
    : [];
  return [...inputs, ...datasets, ...custom];
}

function hasCustom(value: unknown): boolean {
  if (Value.Check(CustomComponent, value)) {
    return true;
  }
  if (typeof value !== "object" || value === null) {
    return false;
  }
  const children: unknown[] = Object.values(value);
  return children.some(hasCustom);
}
