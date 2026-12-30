// Structural validation for slide deck apps (concept/slides.md).
import { checkSlideDeck, type App, type Slide } from "@dipper/contracts";

function duplicateSlideIds(slides: readonly Slide[]): string[] {
  const seen = new Set<string>();
  const problems: string[] = [];
  for (const slide of slides) {
    if (seen.has(slide.id)) {
      problems.push(`More than one slide has the id "${slide.id}".`);
    }
    seen.add(slide.id);
  }
  return problems;
}

function duplicateElementIds(slide: Slide): string[] {
  const seen = new Set<string>();
  const problems: string[] = [];
  for (const element of slide.elements) {
    if (seen.has(element.id)) {
      problems.push(`Slide "${slide.id}" has more than one element with id "${element.id}".`);
    }
    seen.add(element.id);
  }
  return problems;
}

function appKindProblems(app: App): string[] {
  const problems: string[] = [];
  if (!Array.isArray(app.layout) || app.layout.length !== 0) {
    problems.push("A slide deck uses slides instead of a grid layout. Leave layout empty.");
  }
  if (app.workbook !== undefined || app.custom !== undefined || app.analysis === true) {
    problems.push("An app cannot combine slides with a workbook, custom app, or notebook.");
  }
  return problems;
}

/** Validates slide deck structure, unique IDs, bounds, and dataset references. */
export function slidesProblems(app: App): string[] {
  if (app.slides === undefined) {
    return [];
  }
  const datasets = new Set(Object.keys(app.datasets ?? {}));
  const errors = checkSlideDeck(app.slides, datasets)
    .issues.filter((issue) => issue.severity === "error")
    .map((issue) => issue.message);
  return [
    ...appKindProblems(app),
    ...duplicateSlideIds(app.slides.slides),
    ...app.slides.slides.flatMap(duplicateElementIds),
    ...errors,
  ];
}
