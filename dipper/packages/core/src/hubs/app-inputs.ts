// The input values a hub gives one of its apps (concept/apps.md#hubs), as the app's tab does: the
// hub's filters by the hub's names for them, in place of the inputs they replace, each at the
// hub's default until a value is given, beside the app's own inputs.
import Type from "typebox";
import type { App } from "@dipper/contracts";
import { parseInput } from "../apps/inputs.ts";
import type { Context } from "../command.ts";
import { CommandError } from "../errors.ts";
import { findHub } from "./files.ts";
import { HubId, type HubTab } from "./schema.ts";
import { tabInputs } from "./tab-inputs.ts";

/** The input of a command that reads an app as it stands in a hub. */
export const InHub = Type.Optional({
  ...HubId,
  description:
    "The id of a hub that holds the app, to read it as the hub's tab shows it: the hub's filters start at the hub's defaults, and inputs names them as hub.get does. Published apps only.",
});

type Values = Readonly<Record<string, unknown>>;

interface Asked {
  readonly hub?: string | undefined;
  readonly inputs?: Values | undefined;
  readonly draft?: boolean | undefined;
}

/** The app input a given name stands for in the tab, refused when it stands for none. */
function inputNamed(name: string, app: App, hub: string, tab: HubTab): string {
  if (tab.unbound.includes(name)) {
    throw new CommandError(
      "invalid_input",
      `Hub ${hub}'s filter ${name} doesn't apply to ${app.id}.`,
    );
  }
  const bound = tab.inputs[name];
  if (bound !== undefined) {
    return bound;
  }
  const filter = Object.entries(tab.inputs).find(([, input]) => input === name)?.[0];
  if (filter !== undefined) {
    throw new CommandError(
      "invalid_input",
      `In hub ${hub}, the filter ${filter} replaces ${app.id}'s input ${name}. Give ${filter}.`,
    );
  }
  return name;
}

/** The app's input values: as given, or with `hub`, the hub's filters and what was given over them. */
export async function inputsIn(context: Context, app: App, asked: Asked): Promise<Values> {
  const { hub: id, inputs: given = {}, draft } = asked;
  if (id === undefined) {
    return given;
  }
  if (draft === true) {
    throw new CommandError("invalid_input", "A hub shows the published app. Leave out draft.");
  }
  const { hub, tabs } = await findHub(context, id);
  const tab = tabs.find((each) => each.app === app.id);
  if (tab === undefined) {
    throw new CommandError("not_found", `Hub ${id} has no app ${app.id}.`);
  }
  const { shape, valuesOf } = tabInputs(app, hub.filters ?? {}, tab, context.weekStart);
  const values = valuesOf(given);
  checkGiven(context, app, { hub: id, tab, shape, given, values });
  return values;
}

interface Given {
  readonly hub: string;
  readonly tab: HubTab;
  /** The hub's filters, then the app's own inputs, each by the name a value is given under. */
  readonly shape: Pick<App, "inputs">;
  readonly given: Values;
  readonly values: Values;
}

/** Refuses a given value the tab wouldn't take, which the page leaves out. */
function checkGiven(context: Context, app: App, asked: Given): void {
  const { hub, tab, shape, given, values } = asked;
  for (const [name, value] of Object.entries(given)) {
    const input = inputNamed(name, app, hub, tab);
    const definition = app.inputs?.[input];
    if (definition === undefined) {
      throw new CommandError(
        "invalid_input",
        `Hub ${hub} has no filter or input named ${name} for ${app.id}.`,
      );
    }
    // The hub's filter may offer less than the app's input does, and the page holds it to both.
    const shared = shape.inputs?.[name] ?? definition;
    for (const parsed of [
      parseInput({}, name, shared, value, context.weekStart),
      parseInput(app, input, definition, value, context.weekStart),
    ]) {
      if (!parsed.ok) {
        throw new CommandError("invalid_input", parsed.problem);
      }
    }
    // The tab leaves out a value for an input the app locks.
    if (!Object.hasOwn(values, input)) {
      throw new CommandError("invalid_input", `${app.id} keeps ${name} fixed.`);
    }
  }
}
