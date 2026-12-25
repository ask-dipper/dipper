// app.component.get and app.component.bundle: the code of a dashboard's custom components
// (concept/custom-components.md). app.edit changes it, with component.code.
import Type from "typebox";
import { AppId, CodeName, CodePath, Name } from "@dipper/contracts";
import { bundleComponent } from "../apps/components/bundle.ts";
import { customCards, filesIn, ownFolders } from "../apps/components/code.ts";
import { codeNotes } from "../apps/components/review.ts";
import { ComponentBundleResult } from "../apps/components/schema.ts";
import { appWithCode, FromDraft } from "../apps/drafts/draft.ts";
import { defineCommand } from "../command.ts";
import { CommandError } from "../errors.ts";
import { strict } from "../strict.ts";

export const appComponentGet = defineCommand({
  name: "app.component.get",
  summary: "Returns the code of a dashboard's own custom components.",
  example: { app: "weekly-sales", draft: true },
  description:
    "Returns the files of a dashboard's own custom components, by component folder, with the cards each one draws and notes such as hard-coded colors. Reads the published app, or its draft with draft: true for editors. Change the code with app.edit's component.code op. app.component.shared returns a shared one's.",
  input: Type.Object({ app: AppId, name: Type.Optional(CodeName), draft: FromDraft }, strict),
  output: Type.Object(
    {
      app: AppId,
      components: Type.Array(
        Type.Object(
          {
            name: CodeName,
            cards: Type.Array(Name),
            files: Type.Record(CodePath, Type.String()),
            notes: Type.Array(Type.String()),
          },
          strict,
        ),
      ),
    },
    strict,
  ),
  effects: "read",
  mcp: "developer",
  role: "viewer",
  run: async ({ app: id, name, draft }, context) => {
    const { app, files } = await appWithCode(context, id, draft);
    const cards = customCards(app);
    const folders = ownFolders(app).filter((folder) => name === undefined || folder === name);
    if (name !== undefined && folders.length === 0) {
      throw new CommandError("not_found", `No card of ${id} uses the code ${name}.`);
    }
    return {
      result: {
        app: id,
        components: folders.map((folder) => {
          const own = filesIn(files, folder);
          return {
            name: folder,
            cards: cards.filter((each) => each.folder === folder).map(({ card }) => card.id),
            files: own,
            notes: codeNotes(own),
          };
        }),
      },
    };
  },
});

export const appComponentBundle = defineCommand({
  name: "app.component.bundle",
  summary: "Compiles a custom component for its sandboxed frame.",
  description:
    "Compiles the code of one custom component and returns its hash and the options it declares. With page: true, it also returns the HTML its isolated frame loads.",
  input: Type.Object(
    {
      app: AppId,
      component: Name,
      draft: FromDraft,
      page: Type.Optional(Type.Boolean()),
      reads: Type.Optional(
        Type.String({
          description:
            "The card's datasets and inputs as the page holds them. Refused as a conflict once the app has others.",
        }),
      ),
    },
    strict,
  ),
  output: ComponentBundleResult,
  effects: "read",
  mcp: false,
  agent: false,
  role: "viewer",
  run: async ({ app, component, draft = false, page = false, reads }, context) => {
    const bundle = await bundleComponent(context, {
      app,
      component,
      draft,
      reads,
    });
    const { hash, options } = bundle;
    return { result: { hash, options, ...(page ? { page: bundle.page } : {}) } };
  },
});
