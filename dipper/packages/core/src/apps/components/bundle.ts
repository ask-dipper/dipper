// The page a custom component's code runs in, under the same limits as a custom app's
// (concept/custom-components.md#safety).
import { SHARED_ENTRY, type ComponentOptions } from "@dipper/contracts";
import type { Context } from "../../command.ts";
import { CommandError } from "../../errors.ts";
import { needsWebServer } from "../../kept.ts";
import { sandboxPage, type SandboxPage } from "../custom/bundle.ts";
import type { CustomBundleInput } from "../custom/bundler.ts";
import { appWithCode } from "../drafts/draft.ts";
import { codeOf, customCards } from "./code.ts";
import { cardReads } from "./reads.ts";
import { declaredOptions } from "./review.ts";
import { findComponent } from "./shared.ts";

export interface ComponentBundle {
  readonly hash: string;
  readonly options: ComponentOptions;
  readonly page: SandboxPage;
}

/**
 * Compiles the code of one card, of the published app or its draft. `reads` is what the page that
 * asks holds for the card (reads.ts). New code never runs on the data of an older version.
 */
export async function bundleComponent(
  context: Context,
  {
    app: id,
    component,
    draft,
    reads,
  }: { app: string; component: string; draft: boolean; reads?: string | undefined },
): Promise<ComponentBundle> {
  const { app, files } = await appWithCode(context, id, draft);
  const card = customCards(app).find((each) => each.card.id === component);
  if (reads !== undefined && (card === undefined || reads !== cardReads(app, card.card))) {
    throw new CommandError("conflict", "Reload the page to see the new version.");
  }
  if (card === undefined) {
    throw new CommandError("not_found", `App ${id} has no custom component ${component}.`);
  }
  return bundled(context, { id, entry: card.entry, files: codeOf(files, card) });
}

/** Compiles a published component everyone here shares, for a chat answer, which is in no app. */
export async function bundleShared(context: Context, name: string): Promise<ComponentBundle> {
  const { files } = await findComponent(context, name);
  return bundled(context, { id: name, entry: SHARED_ENTRY, files });
}

async function bundled(
  context: Context,
  code: Pick<CustomBundleInput, "id" | "entry" | "files">,
): Promise<ComponentBundle> {
  if (context.bundleCustomApp === undefined) {
    throw needsWebServer(
      context,
      "Compiling a custom component",
      "This web server has nothing to compile custom components with.",
    );
  }
  const declared = declaredOptions(code.files);
  if ("problem" in declared) {
    throw new CommandError("invalid_input", declared.problem);
  }
  const compiled = await context.bundleCustomApp({ kind: "component", ...code });
  return { hash: compiled.hash, options: declared.options, page: sandboxPage(compiled) };
}
