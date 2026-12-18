import {
  readsDataset,
  section,
  type App,
  type DataComponent,
  type DynamicSummary,
} from "@dipper/contracts";
import { placedComponents } from "./tree.ts";

/** Read in page order. A section spans the space between headings, including above the first. */
export function summarySources(app: App, { id, context }: DynamicSummary): DataComponent[] {
  const components = placedComponents(app).map(({ component }) => component);
  if (context === "section") {
    const index = components.findIndex((component) => component.id === id);
    if (index === -1) {
      return [];
    }
    const before = components.findLastIndex((component, i) => i < index && section.is(component));
    const after = components.findIndex((component, i) => i > index && section.is(component));
    return components.slice(before + 1, after === -1 ? undefined : after).filter(readsDataset);
  }
  const data = components.filter(readsDataset);
  if (!Array.isArray(context)) {
    return data;
  }
  const selected = new Set(context);
  return data.filter((component) => selected.has(component.id));
}
