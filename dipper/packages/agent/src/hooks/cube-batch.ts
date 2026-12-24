// Offers the publish_cube_drafts tool once a conversation drafts a model change, rather than in every
// chat's first prompt: the tool is deferred until a call about a draft brings it.
import { CodeResult, DRAFT_KINDS } from "@dipper/core";
import type { ToolExecutionResult } from "@earendil-works/pi-durable";
import { fits, resultIn } from "../content/blocks.ts";
import { scriptSteps } from "../conversations/script-steps.ts";
import {
  CODE_RUN,
  PUBLISH_CUBE_DRAFTS,
  sourceOf,
  type Call,
} from "../command-runtime/command-names.ts";

/** The commands whose results bring the batch tool. */
const CUBE_DRAFTS = new Set([
  ...DRAFT_KINDS.filter((kind) => kind.batchable !== undefined).map((kind) => kind.draftCommand),
  "cube.join.preview",
  "draft.get",
  "draft.preview",
]);

/** The commands that worked: the call's own, or those its script ran, even if it then failed. */
function commandsRun(call: Call, result: ToolExecutionResult): readonly string[] {
  const command = sourceOf(call);
  if (command !== CODE_RUN) {
    return result.isError === true ? [] : [command];
  }
  const texts = (result.output ?? []).flatMap((item) => (item.type === "text" ? [item.text] : []));
  const calls = resultIn(texts, fits(CodeResult))?.result.calls ?? [];
  return [
    ...calls.flatMap(({ command: called, ok }) => (ok ? [called] : [])),
    ...(scriptSteps(texts)?.changed ?? []),
  ];
}

/** The result with the batch tool added, after a call about a model draft that worked. */
export function withCubeBatch(call: Call, result: ToolExecutionResult): ToolExecutionResult {
  if (!commandsRun(call, result).some((command) => CUBE_DRAFTS.has(command))) {
    return result;
  }
  const addTools = new Set([...(result.control?.addTools ?? []), PUBLISH_CUBE_DRAFTS]);
  return { ...result, control: { ...result.control, addTools: [...addTools] } };
}
