// A workflow (concept/workflows.md): a saved list of tasks, where a step can use what an earlier one
// gave. The file in the client repo, the draft, and a run all hold this shape.
import Type, { type Static } from "typebox";
import { draftBody } from "../drafts/schemas.ts";
import { strict } from "../strict.ts";
import { TaskCall } from "../tasks/call.ts";

/** What an input or a step is called, and how "$name" finds it. */
const NAME = "^[a-z][a-z0-9_]{0,63}$";

export const WorkflowName = Type.String({
  pattern: NAME,
  description: "The workflow's name, in lowercase words, such as weekly_groups.",
});

export const Given = Type.Union([Type.String({ maxLength: 2000 }), Type.Number()]);
export type Given = Static<typeof Given>;

const WorkflowInput = Type.Object(
  {
    type: Type.Enum(["text", "number", "date"], { description: "A date is YYYY-MM-DD." }),
    about: Type.Optional(Type.String({ maxLength: 200 })),
    default: Type.Optional(Given),
  },
  strict,
);
export type WorkflowInput = Static<typeof WorkflowInput>;

const When = Type.Object(
  {
    value: Type.String({
      description: 'A number, or rows, which count as how many there are: "$customers.rows".',
    }),
    atLeast: Type.Optional(Type.Number()),
    below: Type.Optional(Type.Number()),
  },
  {
    ...strict,
    description: "Leaves the step out unless the number fits. What it would give is then null.",
  },
);
export type When = Static<typeof When>;

const WorkflowStep = Type.Object(
  {
    id: Type.String({ pattern: NAME, description: "What later steps call it." }),
    task: TaskCall.properties.name,
    input: Type.Record(Type.String(), Type.Unknown(), {
      description:
        'What it is given, as its command, function or workflow takes it. A value written "$week" is the input week, and "$customers.rows" is what the step customers gave under rows. Only a whole value can be one. Write "$$" for a text that starts with $ and a letter.',
    }),
    when: Type.Optional(When),
  },
  strict,
);
export type WorkflowStep = Static<typeof WorkflowStep>;

export const Workflow = Type.Object(
  {
    title: Type.String({ pattern: "\\S", maxLength: 100 }),
    about: Type.Optional(
      Type.String({ maxLength: 500, description: "What it does, in a sentence or two." }),
    ),
    inputs: Type.Optional(
      Type.Record(Type.String({ pattern: NAME }), WorkflowInput, {
        ...strict,
        description: "What a run is given, by name. One without a default must be given.",
      }),
    ),
    steps: Type.Array(WorkflowStep, {
      minItems: 1,
      maxItems: 20,
      description: "What it does, in order. A step can use only the ones before it.",
    }),
    output: Type.Optional(
      Type.Unknown({
        description: 'What a run gives, such as "$names", or an object of such values.',
      }),
    ),
  },
  strict,
);
export type Workflow = Static<typeof Workflow>;

/** A workflow by its name, as a draft keeps it. */
export const NamedWorkflow = Type.Object({ name: WorkflowName, ...Workflow.properties }, strict);
export type NamedWorkflow = Static<typeof NamedWorkflow>;

export const WorkflowDraftBody = draftBody(NamedWorkflow);
export type WorkflowDraftBody = Static<typeof WorkflowDraftBody>;
