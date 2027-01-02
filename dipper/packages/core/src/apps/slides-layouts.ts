// slide.apply_layout: Dipper finds the layout in the deck's theme, the company's or its own, and
// turns the op into one that holds the elements, so a later change to a layout never reaches a slide.
import {
  layoutElements,
  type AppEditOp,
  type AppOp,
  type ApplySlideLayout,
  type WorkspaceSlideLibrary,
} from "@dipper/contracts";
import { isMap, type Document } from "yaml";
import { CommandError } from "../errors.ts";

export const isLayoutOp = (op: AppEditOp | AppOp): op is ApplySlideLayout =>
  op.op === "slide.apply_layout";

/** The op a deck keeps for the layout, as its theme and datasets are at that point. */
export function layoutOp(
  doc: Document,
  { id, layout, from }: ApplySlideLayout,
  library: WorkspaceSlideLibrary,
): AppOp {
  const themeId = doc.getIn(["slides", "themeId"]);
  const datasets = doc.get("datasets");
  const found = layoutElements(id, layout, {
    library,
    from,
    themeId: typeof themeId === "string" ? themeId : undefined,
    datasets: isMap(datasets) ? datasets.items.map(({ key }) => String(key)) : [],
  });
  if (found === undefined) {
    throw new CommandError(
      "not_found",
      `There is no slide layout ${layout} for this deck. app.slides.layouts with the deck as app lists its layouts.`,
    );
  }
  return {
    op: "slide.layout.set",
    id,
    ...(found.builtIn === undefined ? {} : { layout: found.builtIn }),
    ...(found.background === undefined ? {} : { background: found.background }),
    elements: found.elements,
  };
}
