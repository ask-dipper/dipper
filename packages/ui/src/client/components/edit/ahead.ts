// A component as the Edit menu's changes leave it, shown before the server answers
// (concept/apps.md#hand-edits). Each control builds its change from what the menu shows, so two
// quick clicks build on each other: the second $ or decimal keeps the first. The ops go to the
// server one at a time, in the order they were made, and a change that changes nothing isn't sent.
import { Component } from "@dipper/core/browser";
import { useOptimisticEdits, type Preview } from "../../data/optimistic-edits.ts";
import { Value } from "typebox/value";
import type { SendOp } from "../../layout/edit/context.ts";

/** The component with each field set, and each set to null removed, as core's op leaves it. */
export function updated(component: Component, set: Readonly<Record<string, unknown>>): Component {
  const fields = Object.entries({ ...component, ...set }).filter(([, value]) => value !== null);
  const next: unknown = Object.fromEntries(fields);
  // A change the app file refuses leaves the component as it was.
  return Value.Check(Component, next) ? next : component;
}

interface Ahead {
  /** The component to show: as the changes in flight leave it, else the app's own. */
  readonly component: Component;
  readonly edit: SendOp;
}

const ahead: Preview<Component> = (from, op) => {
  if (op.op !== "component.update") {
    return from;
  }
  const next = updated(from, op.set);
  return Value.Equal(next, from) ? undefined : next;
};

export function useAhead(component: Component, edit: SendOp): Ahead {
  const { shown, send } = useOptimisticEdits(component, edit, ahead);
  return { component: shown, edit: send };
}
