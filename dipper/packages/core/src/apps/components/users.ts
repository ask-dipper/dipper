// The published apps drawn by a shared component (concept/custom-components.md#sharing-one), and what
// a new version of it would stop. They have every app, so say them to a person with
// componentUserNames (model-use-names.ts).
import type { App } from "@dipper/contracts";
import type { Context } from "../../command.ts";
import { listAppIds, readApp } from "../files.ts";
import { codeOf, customCards } from "./code.ts";
import { cardProblems } from "./review.ts";
import { publishedCode } from "./shared.ts";
import type { SharedComponent } from "./schema.ts";

export async function appsDrawnBy(
  { repoDir, weekStart }: Pick<Context, "repoDir" | "weekStart">,
  name: string,
): Promise<App[]> {
  const apps = await Promise.all(
    (await listAppIds(repoDir)).map(async (id) => readApp(repoDir, id, weekStart)),
  );
  return apps.flatMap((checked) =>
    checked?.ok === true && customCards(checked.app).some(({ shared }) => shared === name)
      ? [checked.app]
      : [],
  );
}

/** What stops the app's cards from drawing with the new version that the published one didn't. */
export async function newProblems(
  repoDir: string,
  app: App,
  { name, files }: SharedComponent,
): Promise<string[]> {
  const published = await publishedCode(repoDir, app);
  return customCards(app)
    .filter(({ shared }) => shared === name)
    .flatMap((each) => {
      const before = new Set(cardProblems(app, each.card, codeOf(published, each)));
      return cardProblems(app, each.card, files).filter((problem) => !before.has(problem));
    });
}
