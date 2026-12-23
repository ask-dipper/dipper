// Compiles an app's custom components, and draws them in a headless browser to see that they work
// (concept/custom-components.md#editing-and-publishing).
import type { App } from "@dipper/contracts";
import type { Context } from "../../command.ts";
import { CommandError } from "../../errors.ts";
import { appCaptureTarget } from "../capture-target.ts";
import { withRenderedPage, type Capture } from "../render.ts";
import { customCards, filesIn, type CodeFiles } from "./code.ts";

type Card = ReturnType<typeof customCards>[number];

/** Why the cards the page drew failed, by their ids. The page writes it in data-code-error. */
export type DrawCheck = (
  capture: Pick<Capture, "url" | "renderToken" | "signal">,
) => Promise<Readonly<Record<string, string>>>;

const drawnInChromium: DrawCheck = async (capture) =>
  withRenderedPage(capture, async (page) => {
    const failures: Record<string, string> = {};
    for (const failed of await page.locator("[data-code-error]").all()) {
      const id = await failed.getAttribute("data-code-of");
      failures[id ?? ""] = (await failed.getAttribute("data-code-error")) ?? "";
    }
    return failures;
  });

/** The type errors in a component's files, by their paths in its folder. */
export type CodeChecker = (files: Readonly<Record<string, string>>) => Promise<string[]>;

/** Why the code doesn't compile, or undefined when it does or nothing here can compile it. */
export async function compileProblem(
  context: Context,
  app: App,
  { card, folder, entry }: Card,
  files: CodeFiles,
): Promise<string | undefined> {
  if (context.bundleCustomApp === undefined) {
    return undefined;
  }
  try {
    const own = filesIn(files, folder);
    await context.bundleCustomApp({ kind: "component", id: app.id, entry, files: own });
    return undefined;
  } catch (error) {
    if (error instanceof CommandError) {
      return `${card.id}: ${error.message}`;
    }
    throw error;
  }
}

async function undrawn(
  context: Context,
  app: App,
  cards: readonly Card[],
  draft: boolean,
): Promise<string[]> {
  if (context.webUrl === undefined) {
    return [];
  }
  const target = appCaptureTarget(app, {}, context, "Drawing needs Dipper's web server.");
  const url = new URL(target.url);
  if (draft) {
    url.searchParams.set("summaryDraft", "1");
  }
  const failures = await (context.drawCheck ?? drawnInChromium)({
    ...target,
    url: url.href,
    ...(context.signal === undefined ? {} : { signal: context.signal }),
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
