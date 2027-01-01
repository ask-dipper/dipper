// Which part of a draft an agent should look at after its edit. Only a picture says what code
// draws, so an edit to a custom app or a custom component comes back with one.
import { AppEditOp, type App } from "@dipper/contracts";
import Type from "typebox";
import { Value } from "typebox/value";
import type { ChatStep } from "../chat-steps.ts";
import { EditedApp } from "../apps/drafts/schema.ts";
import { customCards } from "../apps/components/code.ts";

const CustomWrite = Type.Object({ id: Type.String() });
const Ops = Type.Object({ ops: Type.Array(AppEditOp) });

export interface Look {
  readonly app: string;
  /** One card, when the edit changed only that one's drawing. */
  readonly component?: string;
}

interface Touched {
  readonly folder?: string;
  readonly card?: string;
  /** The functions and tables it writes, by name. */
  readonly uses?: readonly string[];
}

const FILE_NAME = /^(?:functions|tables)\/([a-z0-9_]+)\./;

/**
 * What the op says about code: the folder it writes, or the card it adds or changes. Nothing for a
 * copy, which never brings a card drawn by code.
 */
function touched(op: AppEditOp): Touched {
  if (op.op === "app.code") {
    const paths = [...Object.keys(op.files ?? {}), ...(op.patches ?? []).map(({ path }) => path)];
    return { uses: paths.flatMap((path) => FILE_NAME.exec(path)?.[1] ?? []) };
  }
  if (op.op === "component.code") {
    return { folder: op.name };
  }
  if (op.op === "component.add") {
    return { card: op.component.id };
  }
  return op.op === "component.update" ? { card: op.id } : {};
}

/** The cards drawn by code whose code or card one of the ops changed. */
function changedCards(app: App, ops: readonly AppEditOp[]): string[] {
  const changes = ops.map(touched);
  return customCards(app)
    .filter(({ card: { id, capabilities = {} }, folder }) => {
      const uses = [...(capabilities.functions ?? []), ...(capabilities.tables ?? [])];
      return changes.some(
        (change) =>
          change.card === id ||
          change.folder === folder ||
          change.uses?.some((name) => uses.includes(name)) === true,
      );
    })
    .map(({ card }) => card.id);
}

function editedCards(input: unknown, result: unknown): Look | undefined {
  if (!Value.Check(Ops, input) || !Value.Check(EditedApp, result)) {
    return undefined;
  }
  const { id, app, problems, draws } = result;
  if (app === null || (problems.length > 0 && draws !== true)) {
    return undefined;
  }
  const [first, ...rest] = changedCards(app, input.ops);
  if (first === undefined) {
    return undefined;
  }
  return rest.length === 0 ? { app: id, component: first } : { app: id };
}

const CUSTOM_EDIT: ChatStep = "app.custom.edit";
const CREATE: ChatStep = "app.create";
const NewCustom = Type.Object({ app: Type.Object({ custom: Type.Object({}) }) });

const APP_EDIT: ChatStep = "app.edit";

/** Whether the command writes a custom app's draft. */
export const writesCustomDraft = (command: string, result: unknown): boolean =>
  command === CUSTOM_EDIT || (command === CREATE && Value.Check(NewCustom, result));

/** What to take a picture of after this command, or undefined when its result says enough. */
export function pictureAfter(command: string, input: unknown, result: unknown): Look | undefined {
  if (command === APP_EDIT) {
    return editedCards(input, result);
  }
  return writesCustomDraft(command, result) && Value.Check(CustomWrite, result)
    ? { app: result.id }
    : undefined;
}
