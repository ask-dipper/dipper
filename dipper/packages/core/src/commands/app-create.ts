// app.create: starts an app of any kind (concept/edit-lifecycle.md#app-drafts). Each kind but a
// spreadsheet and a slide deck starts as a draft.
import { AppId, AppKind, starterSlides, WorkbookCreated } from "@dipper/contracts";
import Type, { type Static } from "typebox";
import { stringify } from "yaml";
import { createCustomAppDraft } from "../apps/custom/draft.ts";
import { CustomStart } from "../apps/custom/input.ts";
import { createAppDraft } from "../apps/drafts/draft.ts";
import { createDeck } from "../apps/drafts/live-deck.ts";
import { AppTitle, CreatedApp, SavedDeck } from "../apps/drafts/schema.ts";
import { mustMakeAnalyses } from "../apps/permissions.ts";
import { readBrandLibrary } from "../apps/slides-brand.ts";
import { createWorkbook } from "../apps/workbook/create.ts";
import { defineCommand, type Context } from "../command.ts";
import { CommandError } from "../errors.ts";
import { strict } from "../strict.ts";
import { offersDeveloperTools } from "../surface.ts";
import { readPreviewedDraft } from "./app-cube-drafts.ts";
import { asCreated } from "./app-drafts.ts";

interface NewApp {
  readonly app: string;
  readonly title: string;
}

/** What a new app's file holds of its kind, beside its id, title and owner. */
const PARTS = {
  dashboard: async () => Promise.resolve({}),
  notebook: async () => Promise.resolve({ analysis: true }),
} as const;

/** Starts a new app's draft, owned by the person. An id already taken is a conflict. */
export async function createApp(
  context: Context,
  { app: id, title }: NewApp,
  kind: keyof typeof PARTS = "dashboard",
): Promise<void> {
  if (kind === "notebook") {
    mustMakeAnalyses(context.person);
  }
  const file = {
    id,
    title,
    owner: context.person.email,
    ...(await PARTS[kind]()),
    layout: [],
  };
  await createAppDraft(context, id, stringify(file, { lineWidth: 100 }));
}

/** Saves a new deck in the company's default theme. */
async function createSlides(context: Context, { app: id, title }: NewApp): Promise<SavedDeck> {
  const slides = starterSlides(title, await readBrandLibrary(context.repoDir));
  return createDeck(context, id, async () =>
    Promise.resolve({ id, title, owner: context.person.email, slides, layout: [] }),
  );
}

async function createCustom(context: Context, given: NewApp & Static<typeof CustomStart>) {
  if (!offersDeveloperTools(context.surface)) {
    throw new CommandError("forbidden", "Over MCP, only the developer profile makes custom apps.");
  }
  return createCustomAppDraft(context, given);
}

export const appCreate = defineCommand({
  name: "app.create",
  description: `Creates an app of the kind you name, owned by the person: a dashboard unless you say. Only its owner and admins see it until it is shared with app.set. An id that an app or a draft already has is a conflict, never overwritten. Every kind but a spreadsheet and a slide deck starts as a draft, and isn't published until draft.publish, so app.get doesn't find it until then: read it with draft.get and kind app, the command its result names under next. The result also links to the draft, where people review it. A dashboard starts with no components. slides is a 16:9 deck with a starter title slide, in the company's default theme. It is saved at once, as every later change to it is, with nothing to publish. A notebook is for developers, and editors with the warehouse scope: its datasets are steps, which may also read the warehouse's own tables or hold Python, and which analysis.run runs. Once published, others see the rows its last run left, without its code. A custom app is drawn by its own code: it starts with a pinned runtime and starter files, or the entry, capabilities, datasets and files you give. A spreadsheet is saved at once, with one blank tab named Sheet1.`,
  example: { app: "revenue-plan", title: "Revenue plan", kind: "spreadsheet" },
  input: Type.Object(
    { app: AppId, title: AppTitle, kind: Type.Optional(AppKind), ...CustomStart.properties },
    strict,
  ),
  output: Type.Union([CreatedApp, WorkbookCreated, SavedDeck]),
  effects: "write",
  mcp: "analyst",
  // A spreadsheet or a deck is no draft, but a new one only its owner sees leaves nothing to review.
  draft: true,
  role: "editor",
  run: async ({ kind = "dashboard", ...given }, context) => {
    const { app, title, ...start } = given;
    if (kind === "custom") {
      return { result: asCreated(context, await createCustom(context, given)) };
    }
    const [extra] = Object.keys(start);
    if (extra !== undefined) {
      throw new CommandError("invalid_input", `${extra} is only for an app of the kind custom.`);
    }
    if (kind === "spreadsheet") {
      return { result: await createWorkbook(context, { app, title }) };
    }
    if (kind === "slides") {
      return { result: await createSlides(context, { app, title }) };
    }
    await createApp(context, { app, title }, kind);
    return { result: asCreated(context, await readPreviewedDraft(context, app)) };
  },
});
