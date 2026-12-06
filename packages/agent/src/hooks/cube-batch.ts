// Offers the publish_cube_drafts tool once a conversation drafts a model change, rather than in every
// chat's first prompt: the tool is deferred until a call about a draft brings it.
import { DRAFT_KINDS } from "@dipper/core";
import type { ToolExecutionResult, ToolHookCall } from "@earendil-works/pi-durable";
import { PUBLISH_CUBE_DRAFTS } from "../command-runtime/command-names.ts";
import { sourceOf } from "./results.ts";

/** The commands whose results bring the batch tool. */
const CUBE_DRAFTS = new Set([
  ...DRAFT_KINDS.filter((kind) => kind.batchable !== undefined).map((kind) => kind.draftCommand),
  "cube.join.preview",
  "draft.get",
  "draft.preview",
]);

/** The result with the batch tool added, after a call about a model draft that worked. */
export function withCubeBatch(
  call: Pick<ToolHookCall, "name" | "arguments">,
  result: ToolExecutionResult,
): ToolExecutionResult {
  if (result.isError === true || !CUBE_DRAFTS.has(sourceOf(call))) {
    return result;
  }
  const addTools = new Set([...(result.control?.addTools ?? []), PUBLISH_CUBE_DRAFTS]);
  return { ...result, control: { ...result.control, addTools: [...addTools] } };
}
