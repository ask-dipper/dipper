// Parts of the app spec that later build steps add. Naming them gives a clearer answer than the
// schema errors they would otherwise cause.
import Type from "typebox";
import { Value } from "typebox/value";

const Entries = Type.Record(Type.String(), Type.Unknown());
const Sourced = Type.Object({ source: Type.String() });
const TableInput = Type.Object({ type: Type.Literal("table") });
/** The sources Dipper runs. Provisional and MCP datasets come later. */
const SOURCES = new Set(["cube", "derived", "function", "python", "warehouse"]);
const Parts = Type.Object({
  inputs: Type.Optional(Entries),
  datasets: Type.Optional(Entries),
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
  return [...inputs, ...datasets];
}
