// The page a custom component's code runs in, under the same limits as a custom app's
// (concept/custom-components.md#safety).
import { randomBytes } from "node:crypto";
import type { ComponentOptions } from "@dipper/contracts";
import type { Context } from "../../command.ts";
import { CommandError } from "../../errors.ts";
import { sandboxHtml } from "../custom/bundle.ts";
import { appWithCode } from "../drafts/draft.ts";
import { customCards, filesIn } from "./code.ts";
import { declaredOptions } from "./review.ts";

export interface ComponentBundle {
  readonly hash: string;
  readonly options: ComponentOptions;
  readonly nonce: string;
  readonly html: string;
}

/** Compiles the code of one card, of the published app or its draft. */
export async function bundleComponent(
  context: Context,
  { app: id, component, draft }: { app: string; component: string; draft: boolean },
): Promise<ComponentBundle> {
  if (context.bundleCustomApp === undefined) {
    throw new CommandError("not_set_up", "Custom components compile only on Dipper's web server.");
  }
  const { app, files } = await appWithCode(context, id, draft);
  const card = customCards(app).find((each) => each.card.id === component);
  if (card === undefined) {
    throw new CommandError("not_found", `App ${id} has no custom component ${component}.`);
  }
  const own = filesIn(files, card.folder);
  const declared = declaredOptions(own);
  if ("problem" in declared) {
    throw new CommandError("invalid_input", declared.problem);
  }
  const { entry } = card;
  const compiled = await context.bundleCustomApp({ kind: "component", id, entry, files: own });
  const nonce = randomBytes(16).toString("base64");
  return {
    hash: compiled.hash,
    options: declared.options,
    nonce,
    html: sandboxHtml(compiled, nonce),
  };
}
