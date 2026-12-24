import type { AppEditOp, AppRecipe } from "@dipper/contracts";

/** Whether the op is a recipe, which a draft never holds. */
export const isRecipe = (op: AppEditOp): op is AppRecipe =>
  op.op === "component.copy" || op.op === "document.metric.insert";
