// Compiles an app's custom components, and draws them in a headless browser to see that they work
// (concept/custom-components.md#editing-and-publishing).
import type { App } from "@dipper/contracts";
import type { Context } from "../../command.ts";
import { CommandError } from "../../errors.ts";
import { appCaptureTarget } from "../capture-target.ts";
import type { CustomBundleInput } from "../custom/bundler.ts";
import { withRenderedPage } from "../render.ts";
import type { DrawCheck } from "./checks.ts";
import { codeOf, customCards, type CodeFiles, type CustomCard } from "./code.ts";

const drawnInChromium: DrawCheck = async (target) =>
  withRenderedPage(target, async (page) => {
    const failures: Record<string, string> = {};
    for (const failed of await page.locator("[data-code-error]").all()) {
      const id = await failed.getAttribute("data-code-of");
      failures[id ?? ""] = (await failed.getAttribute("data-code-error")) ?? "";
    }
    return failures;
  });

/** Why a component's code doesn't compile, or undefined when it does or nothing here can compile it. */
async function uncompiled(
  { bundleCustomApp }: Pick<Context, "bundleCustomApp">,
  code: Pick<CustomBundleInput, "id" | "entry" | "files" | "fonts">,
): Promise<string | undefined> {
  if (bundleCustomApp === undefined) {
    return undefined;
  }
  try {
    await bundleCustomApp({ kind: "component", ...code });
    return undefined;
  } catch (error) {
    if (error instanceof CommandError) {
      return error.message;
    }
    throw error;
  }
}

/** Why the code that draws a card doesn't compile. */
export async function compileProblem(
  context: Context,
  app: App,
  custom: CustomCard,
  files: CodeFiles,
): Promise<string | undefined> {
  const { card, entry } = custom;
  const problem = await uncompiled(context, {
    id: app.id,
    entry,
    files: codeOf(files, custom),
    ...(card.fonts === undefined ? {} : { fonts: card.fonts }),
  });
  return problem === undefined ? undefined : `${card.id}: ${problem}`;
}

async function undrawn(
  context: Context,
  app: App,
  cards: readonly CustomCard[],
  draft: boolean,
): Promise<string[]> {
  if (context.webUrl === undefined) {
    return [];
  }
  const target = appCaptureTarget(app, {}, context, "Drawing needs Dipper's web server.");
  const url = new URL(target.url);
  if (draft) {
    url.searchParams.set("summaryDraft", "1");
    // This decides a publish, so the page must not read cube drafts nobody has published.
    url.searchParams.set("publishedCubes", "1");
  }
  const failures = await (context.drawCheck ?? drawnInChromium)({
    ...target,
    url: url.href,
  });
  return cards.flatMap(({ card }) => {
    const failure = failures[card.id];
    return failure === undefined ? [] : [`${card.id} doesn't draw: ${failure}`];
  });
}

/**
 * Why the custom components named in `only` can't be published: their code doesn't compile, or it
 * fails when the app is drawn with its data. Empty where nothing here can compile or draw.
 */
export async function drawProblems(
  context: Context,
  app: App,
  files: CodeFiles,
  { draft, only }: { readonly draft: boolean; readonly only: ReadonlySet<string> },
): Promise<string[]> {
  const cards = customCards(app).filter(({ card }) => only.has(card.id));
  if (cards.length === 0) {
    return [];
  }
  const compiled = await Promise.all(
    cards.map(async (card) => compileProblem(context, app, card, files)),
  );
  const problems = compiled.filter((problem) => problem !== undefined);
  return problems.length > 0 ? problems : undrawn(context, app, cards, draft);
}
