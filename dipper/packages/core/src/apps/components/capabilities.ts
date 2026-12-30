// Reviews what a grid app's cards may do besides draw, by the rules of a custom app
// (concept/custom-components.md#what-a-card-may-do).
import type { App, CustomReview } from "@dipper/contracts";
import { capabilitiesOf, hasCapabilities } from "../capabilities.ts";
import { reviewDeclared } from "../custom/check.ts";
import { appCodeIn, customCards, usedCode, type CodeFiles } from "./code.ts";

interface Version {
  readonly app: App;
  /** The app's own code. */
  readonly files: CodeFiles;
}

/** The cards that can't have capabilities at all. */
function misplaced(app: App): string[] {
  const cards = customCards(app).filter(({ card }) => card.capabilities !== undefined);
  if (cards.length > 0 && app.analysis === true) {
    return ["A notebook's cards only draw, so they can't have capabilities. Use a dashboard."];
  }
  return cards.flatMap(({ card, shared }) =>
    shared === undefined
      ? []
      : [
          `${card.id} is drawn by ${shared}, which everyone here shares, so it can't have capabilities. Copy its code into this app with component.code first.`,
        ],
  );
}

/** What a publish would let the cards do, or undefined when they only draw, now and before. */
export function reviewCards(
  { app, files }: Version,
  published: Version | undefined,
): { readonly review: CustomReview; readonly problems: string[] } | undefined {
  const own = appCodeIn(usedCode(app, files));
  const before = appCodeIn(published?.files ?? {});
  const drawsOnly = ({ app: each }: Version) => !hasCapabilities(each);
  if (
    drawsOnly({ app, files }) &&
    (published === undefined || drawsOnly(published)) &&
    Object.keys({ ...own, ...before }).length === 0
  ) {
    return undefined;
  }
  const { problems, checks, ...declared } = reviewDeclared(
    { capabilities: capabilitiesOf(app), files: own },
    {
      capabilities: published === undefined ? undefined : capabilitiesOf(published.app),
      files: before,
    },
    misplaced(app),
  );
  return {
    // The draft's own list of changed code says which files change.
    review: { files: [], ...declared, checks: [...checks] },
    problems: [...problems, ...declared.migrations.problems],
  };
}
