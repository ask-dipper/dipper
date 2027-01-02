// The check after an app edit (concept/agent-runtime.md#checking-an-edit). A change to an app
// returns its draft, or a slide deck as saved, which says whether the file is valid but not whether
// its components still draw. So Dipper runs app.check on what the change left and adds what it found to the result: the AI
// model sees a component it broke, and how its numbers are written, without having to ask.
import { runAs } from "./run-as.ts";
import type { AgentContext } from "../runtime.ts";
import { commandDefinition, type Envelope } from "@dipper/core";
import Type from "typebox";
import { Value } from "typebox/value";

/** The parts of a draft (core's DraftView), or of a deck saved live (SavedDeck), the check needs. */
const Changed = Type.Object({
  id: Type.String(),
  app: Type.Union([Type.Object({}), Type.Null()]),
  changed: Type.Array(Type.String()),
  live: Type.Optional(Type.Literal(true)),
});

/** A change to one component or to the layout, which can break only the components it changed. */
const ONE_COMPONENT = /^app\.(component|layout)\./;
const SingleOp = Type.Object({ ops: Type.Tuple([Type.Object({ op: Type.String() })]) });

function checksOne(name: string, input: unknown): boolean {
  return (
    ONE_COMPONENT.test(name) ||
    (name === "app.edit" &&
      Value.Check(SingleOp, input) &&
      ONE_COMPONENT.test(`app.${input.ops[0].op}`))
  );
}

const writes = (name: string): boolean => commandDefinition(name)?.effects === "write";

/** app.check's input for the draft or the saved deck a write returned, or nothing when there is nothing to check. */
function checkInput(
  name: string,
  result: unknown,
  edit: unknown,
): Record<string, unknown> | undefined {
  // A draft that doesn't check has no app to draw, and its own problems say why.
  if (!writes(name) || !Value.Check(Changed, result) || result.app === null) {
    return undefined;
  }
  const input = { app: result.id, ...(result.live === true ? {} : { draft: true }) };
  if (!checksOne(name, edit)) {
    return input;
  }
  return result.changed.length === 0 ? undefined : { ...input, components: result.changed };
}

/**
 * What the app shows after the write, to send with its result: app.check's components, with a
 * deck's slide problems, or why the check didn't run. Nothing for a result that isn't a change to an app.
 */
export async function checkAfter(
  name: string,
  envelope: Envelope,
  as: AgentContext,
  edit: unknown,
): Promise<unknown> {
  const input = envelope.ok ? checkInput(name, envelope.result, edit) : undefined;
  if (input === undefined) {
    return undefined;
  }
  const checked = await runAs("app.check", input, as);
  if (!checked.ok) {
    return `The components couldn't be checked. ${checked.error.code}: ${checked.error.message}`;
  }
  const { result } = checked;
  if (typeof result !== "object" || result === null || !("components" in result)) {
    return result;
  }
  const { components } = result;
  return "slides" in result ? { components, slides: result.slides } : components;
}
