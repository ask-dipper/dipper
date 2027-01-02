// Add to app (concept/chat.md#answers): copies a chat answer's dataset and component into an
// app's draft, or into the draft of a new app, and says which component it became so the page can
// highlight it.
import { strict } from "../strict.ts";
import Type from "typebox";
import { answerOps } from "../apps/add-answer.ts";
import { AnswerParts } from "../apps/answer.ts";
import { AppId } from "@dipper/contracts";
import { defineCommand, type Context } from "../command.ts";
import { entriesOf, openAppDraft, withEntries } from "../apps/drafts/draft.ts";
import { draftState } from "../apps/drafts/replay.ts";
import { AddedAnswer, AppTitle } from "../apps/drafts/schema.ts";
import { CommandError } from "../errors.ts";
import { editAndPreview } from "./app-cube-drafts.ts";
import { createApp } from "./app-create.ts";

/** How many ids a new app tries before it gives up: sales, sales-2, and so on. */
const ID_TRIES = 20;

/** An app id from a title, such as weekly-sales for "Weekly sales". */
function idFrom(title: string): string {
  const id = title
    .toLowerCase()
    .replaceAll(/[^a-z0-9]+/g, "-")
    .replaceAll(/^-|-$/g, "")
    .slice(0, 48)
    .replace(/-$/, "");
  return id === "" ? "app" : id;
}

/** Creates an app with the title under the first id that is free, and returns the id. */
async function createTitled(context: Context, title: string): Promise<string> {
  const base = idFrom(title);
  for (let count = 1; count <= ID_TRIES; count += 1) {
    const id = count === 1 ? base : `${base}-${String(count)}`;
    try {
      await createApp(context, { app: id, title });
      return id;
    } catch (error) {
      if (!(error instanceof CommandError) || error.code !== "conflict") {
        throw error;
      }
    }
  }
  throw new CommandError("conflict", `There are already apps named like ${title}. Pick another.`);
}

/** The app to add to: the one named, or a new one with the title. */
async function targetOf(
  context: Context,
  app: string | undefined,
  title: string | undefined,
): Promise<string> {
  if ((app === undefined) === (title === undefined)) {
    throw new CommandError("invalid_input", "Name an app, or give a title for a new one.");
  }
  if (app === undefined) {
    return createTitled(context, title ?? "");
  }
  const { app: named } = await openAppDraft(context, app, { change: true });
  if (named.slides !== undefined) {
    throw new CommandError(
      "invalid_input",
      `${named.title} is a slide deck, so an answer can't be added to it this way. Ask Dipper in chat to put it on a slide, or add its dataset and chart to the deck with app.edit.`,
    );
  }
  return app;
}

export const appAddAnswer = defineCommand({
  name: "app.add_answer",
  description:
    "Adds a chat answer's dataset and component to an app's draft, as a new last row, with the inputs its dataset reads. Name an app, or give a title to start a new app that holds it. Returns the draft and the new component's id. Nothing is published until draft.publish. A slide deck has no draft and takes no answer this way: add the dataset and a slide element to it with app.edit. Any editor who can see the app can, unless it is locked.",
  input: Type.Object(
    {
      app: Type.Optional(AppId),
      title: Type.Optional(
        Type.Intersect([AppTitle], { description: "The title of a new app, in place of `app`." }),
      ),
      answer: AnswerParts,
    },
    strict,
  ),
  output: AddedAnswer,
  effects: "write",
  role: "editor",
  // The button under an answer in Dipper's chat runs it. Agents edit drafts with app.edit.
  mcp: false,
  agent: false,
  run: async ({ app, title, answer }, context) => {
    const id = await targetOf(context, app, title);
    let component = "";
    const review = await editAndPreview(context, id, (draft, opened) => {
      const current = draftState(draft, opened, context.weekStart).app;
      if (current === undefined) {
        throw new CommandError(
          "invalid_input",
          `The draft of ${id} has problems. Fix them in Review, then add the answer.`,
        );
      }
      const added = answerOps(current, answer);
      component = added.component;
      return withEntries(context, draft, entriesOf(context, added.ops), opened.code);
    });
    return { result: { draft: review, component } };
  },
});
