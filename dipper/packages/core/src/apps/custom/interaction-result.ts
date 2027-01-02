import Type, { type Static } from "typebox";
import { strict } from "../../strict.ts";
import { InteractionReads, type InteractionRead } from "./interaction-read.ts";
import type { InteractionStep } from "./interaction.ts";

const Observation = Type.Object(
  {
    text: Type.String({ description: "An excerpt of the visible text, not field values." }),
    reads: InteractionReads,
    problems: Type.Array(Type.String()),
  },
  strict,
);
const StepResult = Type.Object(
  {
    ...Observation.properties,
    action: Type.Enum(["click", "fill", "select", "drag"]),
    target: Type.String(),
    changed: Type.Boolean({ description: "Whether the visible text changed, not just the input." }),
  },
  strict,
);
export type StepResult = Static<typeof StepResult>;

export const InteractionReport = Type.Object(
  {
    status: Type.Enum(["observed", "passed", "failed"], {
      description: "Observed means no expectation was tested. Stops at the first failure.",
    }),
    initial: Observation,
    steps: Type.Array(StepResult),
    controls: Type.Array(Type.String({ description: "Named controls on the last screen." })),
  },
  strict,
);
export type InteractionReport = Static<typeof InteractionReport>;

type Expected = NonNullable<InteractionStep["expect"]>;
function matches(
  read: InteractionRead,
  { measure, time }: NonNullable<Expected["query"]>,
): boolean {
  if (!read.ok || read.method !== "query" || read.measures?.includes(measure) !== true) {
    return false;
  }
  return (
    time === undefined ||
    read.timeDimensions?.some(
      ({ dimension, dateRange }) =>
        dimension === time.dimension &&
        Array.isArray(dateRange) &&
        dateRange[0] === time.dateRange[0] &&
        dateRange[1] === time.dateRange[1],
    ) === true
  );
}

/** Only the reads made during this step can satisfy it, never those from opening the app. */
export function unmet(
  expected: Expected,
  foundText: boolean,
  changed: boolean,
  reads: InteractionRead[],
): string[] {
  const { text: wanted, query, dataset } = expected;
  const problems: string[] = [];
  if (expected.changed && !changed) {
    problems.push("The visible text didn't change.");
  }
  if (wanted !== undefined && !foundText) {
    problems.push(`Didn't see “${wanted}”.`);
  }
  if (query !== undefined && !reads.some((read) => matches(read, query))) {
    problems.push(`No successful query matched ${JSON.stringify(query)}.`);
  }
  if (
    dataset !== undefined &&
    !reads.some((read) => read.ok && read.method === "dataset" && read.dataset === dataset)
  ) {
    problems.push(`No successful read of dataset ${dataset}.`);
  }
  return problems;
}
