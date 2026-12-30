// What an app's code may do besides drawing (concept/custom-components.md#what-a-card-may-do): a
// custom app says it once for its page, and a grid app says it on each card its own code draws.
import {
  custom,
  type App,
  type CardCapabilities,
  type CustomCapabilities,
} from "@dipper/contracts";
import { placedComponents } from "./tree.ts";

/** The names in any of the lists, each once, or nothing when no list has one. */
function joined<Name extends string>(
  lists: readonly (readonly Name[] | undefined)[],
): Name[] | undefined {
  const names = [...new Set(lists.flatMap((list) => list ?? []))];
  return names.length === 0 ? undefined : names;
}

function together(cards: readonly CardCapabilities[]): CustomCapabilities {
  const tables = joined(cards.map((card) => card.tables));
  const functions = joined(cards.map((card) => card.functions));
  const actions = joined(cards.map((card) => card.actions));
  return {
    ...(cards.some(({ preferences }) => preferences === true) ? { preferences: true } : {}),
    ...(tables === undefined ? {} : { tables }),
    ...(functions === undefined ? {} : { functions }),
    ...(actions === undefined ? {} : { actions }),
  };
}

/** What the app's code may do: a custom app's own list, or what all of a grid app's cards name. */
export function capabilitiesOf(app: App): CustomCapabilities {
  return (
    app.custom?.capabilities ??
    together(
      placedComponents(app).flatMap(({ component }) =>
        custom.is(component) && component.capabilities !== undefined
          ? [component.capabilities]
          : [],
      ),
    )
  );
}

/** Whether the app's code may do anything besides draw. */
export const hasCapabilities = (app: App): boolean => Object.keys(capabilitiesOf(app)).length > 0;
