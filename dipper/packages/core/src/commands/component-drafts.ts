// app.component.share and app.component.unshare, and how draft.* keeps and publishes a component everyone here
// shares (concept/custom-components.md#sharing-one). An editor drafts their own. A developer or an
// admin publishes one, which commits components/<name>/ as them.
import Type from "typebox";
import {
  AppId,
  CodeName,
  ComponentCode,
  SHARED_ENTRY,
  SharedComponentName,
} from "@dipper/contracts";
import { customCards, editedCode, filesIn } from "../apps/components/code.ts";
import { uncompiled } from "../apps/components/draw.ts";
import { codeNotes } from "../apps/components/review.ts";
import { SharedComponent, SharedComponentBody } from "../apps/components/schema.ts";
import {
  componentFile,
  componentProblems,
  descriptionOf,
  findComponent,
  publishedComponents,
} from "../apps/components/shared.ts";
import { componentDrafts } from "../apps/components/stored.ts";
import { appsDrawnBy, newProblems } from "../apps/components/users.ts";
import { appWithCode, FromDraft } from "../apps/drafts/draft.ts";
import { defineCommand, type Context } from "../command.ts";
import { CODE_PUBLISHERS } from "../drafts/authored.ts";
import {
  authoredKind,
  draftShapes,
  namedVersion,
  type DraftStep,
  type KeptKind,
} from "../drafts/kind.ts";
import { ReadVersion, Version } from "../drafts/schemas.ts";
import { clearPublished, mustBeVersion, readDraft, saveDraft } from "../drafts/versioned.ts";
import { CommandError } from "../errors.ts";
import { changeRepoFile } from "../model/change-repo.ts";
import { componentUserNames, folderUse, useWords } from "../model-use-names.ts";
import type { RepoChange } from "../repo/files.ts";
import { strict } from "../strict.ts";

const DRAFTS = componentDrafts.drafts;

const { Named, Kept } = draftShapes(
  { component: SharedComponentName },
  { draft: SharedComponent.properties, body: SharedComponentBody.properties },
);

const Planned = {
  name: SharedComponentName,
  description: Type.String({ description: "What it draws, from the comment that opens it." }),
  usedBy: Type.Array(Type.String(), {
    description: "The apps that draw the published one, and change with it when this is published.",
  }),
  changes: Type.Boolean({ description: "True when publishing changes a published component." }),
};

const published = async (context: Context, name: string): Promise<SharedComponent | undefined> =>
  (await publishedComponents(context.repoDir)).find((each) => each.name === name);

async function planned(context: Context, component: SharedComponent) {
  const { name } = component;
  const [before, usedBy] = await Promise.all([
    published(context, name),
    componentUserNames(context, name),
  ]);
  return {
    name,
    description: descriptionOf(component),
    usedBy,
    changes: before !== undefined,
  };
}

const From = Type.Object(
  {
    app: AppId,
    name: CodeName,
    draft: FromDraft,
  },
  {
    ...strict,
    description:
      "Starts from the code of an app's own component, by its folder there, such as { app: weekly-sales, name: channel-bubbles }.",
  },
);

/** The code of an app's own component, for someone who may open the app. */
async function appCode(
  context: Context,
  { app: id, name, draft }: Type.Static<typeof From>,
): Promise<Record<string, string>> {
  const { app, files } = await appWithCode(context, id, draft);
  if (!customCards(app).some(({ folder }) => folder === name)) {
    throw new CommandError("not_found", `No card of ${id} uses the code ${name}.`);
  }
  return filesIn(files, name);
}

/** What an edit starts from: the app's code it names, or the draft the person sees, or what is published. */
async function startingFrom(
  context: Context,
  name: string,
  from: Type.Static<typeof From> | undefined,
): Promise<Readonly<Record<string, string>>> {
  if (from !== undefined) {
    return appCode(context, from);
  }
  const drafted = await componentDrafts.visible(context, name);
  return (drafted?.definition ?? (await published(context, name)))?.files ?? {};
}

async function requireSound(context: Context, component: SharedComponent): Promise<void> {
  const problems = componentProblems(component);
  const problem =
    problems.length > 0
      ? undefined
      : await uncompiled(context, {
          id: component.name,
          entry: SHARED_ENTRY,
          files: component.files,
        });
  const all = problem === undefined ? problems : [problem];
  if (all.length > 0) {
    throw new CommandError("invalid_input", all.join(" "));
  }
}

export const componentShare = defineCommand({
  name: "app.component.share",
  summary: "Drafts a component everyone here can put in their apps.",
  description:
    "Saves a draft of a component everyone here can use in any app, once its code compiles. Start from an app's own component with from, or write its files. A later call changes only the files it names. It names no columns: options.json declares each column it reads as an option of type field, with required: true when it can't draw without it, so it works on any dataset. Editors draft their own, and only they, developers, and admins see it. Try it on a card with source workspace.<name> in an app's draft. A developer or an admin publishes it with draft.publish and kind component.",
  guidance:
    "Use when the person wants the same component in another app, or for everyone. Read build-a-custom-component with guide.get first. After it is published, point the first app's card at it with component.update and source, so there is one copy.",
  example: {
    name: "workspace.channel_bubbles",
    from: { app: "weekly-sales", name: "channel-bubbles" },
  },
  input: Type.Object(
    {
      name: SharedComponentName,
      from: Type.Optional(From),
      files: ComponentCode.properties.files,
      patches: ComponentCode.properties.patches,
      version: ReadVersion,
    },
    strict,
  ),
  output: Type.Object({
    ...Planned,
    notes: Type.Array(Type.String()),
    version: Version,
  }),
  effects: "write",
  draft: true,
  role: "editor",
  orAdmin: true,
  orSupport: true,
  mcp: "developer",
  run: async ({ name, from, version: expected, ...edit }, context) => {
    if (from === undefined && edit.files === undefined && edit.patches === undefined) {
      throw new CommandError("invalid_input", "app.component.share needs from, files, or patches.");
    }
    const files = editedCode(name, await startingFrom(context, name, from), edit);
    const definition = { name, files };
    await requireSound(context, definition);
    const plan = await planned(context, definition);
    const version = await saveDraft(DRAFTS, context, { definition, expected });
    const types = (await context.checkCode?.(files)) ?? [];
    return { result: { ...plan, notes: [...types, ...codeNotes(files)], version } };
  },
});

/** Refuses a version that stops a published app's card, since every app draws the newest one. */
async function refuseBreaking(context: Context, component: SharedComponent): Promise<void> {
  const broken: string[] = [];
  for (const app of await appsDrawnBy(context, component.name)) {
    const problems = await newProblems(context.repoDir, app, component);
    if (problems.length > 0) {
      const use = await folderUse(context, "app", app.id);
      const [named = ""] = useWords([use]);
      broken.push("words" in use ? `${named}: ${problems.join(" ")}` : `${named}.`);
    }
  }
  if (broken.length > 0) {
    throw new CommandError(
      "invalid_input",
      `${component.name} can't be published, because it would stop cards that draw it. In ${broken.join(" In ")} Keep the options they set working, or publish it under a new name.`,
    );
  }
}

/** Every file of the component as a commit writes it: the new text, or undefined for one that goes. */
function repoChanges(
  name: string,
  before: SharedComponent | undefined,
  after: Readonly<Record<string, string>>,
): RepoChange[] {
  const paths = new Set([...Object.keys(before?.files ?? {}), ...Object.keys(after)]);
  return [...paths]
    .filter((path) => path !== SHARED_ENTRY)
    .map((path) => ({ file: componentFile(name, path), text: after[path] }));
}

const publish: DraftStep = {
  output: Type.Object({ ...Planned, files: Type.Array(Type.String()) }),
  run: async (call, context) => {
    const kept = await readDraft(DRAFTS, context, call.name);
    mustBeVersion(kept, namedVersion(call));
    const { definition } = kept;
    const { name, files } = definition;
    await requireSound(context, definition);
    return changeRepoFile(
      context,
      componentFile(name, SHARED_ENTRY),
      async (before) => {
        mustBeVersion(await readDraft(DRAFTS, context, call.name), kept.version);
        await refuseBreaking(context, definition);
        return {
          text: files[SHARED_ENTRY],
          also: repoChanges(name, await published(context, name), files),
          message: `${before === undefined ? "Add" : "Change"} component ${name}`,
          result: {
            ...(await planned(context, definition)),
            files: Object.keys(files).map((path) => componentFile(name, path)),
          },
        };
      },
      async (held) => {
        await clearPublished(DRAFTS, context, kept, held);
      },
    );
  },
};

/** The kind for draft.*, which shows an editor only the drafts they made. */
export const componentKind: KeptKind = {
  ...authoredKind({
    guidance:
      "Read the draft with draft.get, tell the person what it draws and which apps it changes, then run draft.publish with that version.",
    reach: planned,
    drafts: DRAFTS,
    unpreviewed:
      "try it on a card with its name as source in an app's draft, and read it with draft.get",
    Named,
    Kept,
    listed: {
      fields: { description: Type.String() },
      of: (definition) => ({ description: descriptionOf(definition) }),
    },
  }),
  publish,
};

export const componentUnshare = defineCommand({
  name: "app.component.unshare",
  summary: "Removes a component everyone here shares.",
  description:
    "Removes a published shared component from the client repo and commits the change as the person. Developers and admins only. Refused while an app draws it, naming the apps.",
  input: Type.Object({ name: SharedComponentName }, strict),
  output: Type.Object({ files: Type.Array(Type.String()) }),
  effects: "write",
  ...CODE_PUBLISHERS,
  mcp: "developer",
  run: async ({ name }, context) => {
    const result = await changeRepoFile(context, componentFile(name, SHARED_ENTRY), async () => {
      const gone = await findComponent(context, name);
      const users = await componentUserNames(context, name);
      if (users.length > 0) {
        throw new CommandError(
          "invalid_input",
          `${name} is used by ${users.join(", ")}. Take it out of those first, with app.edit.`,
        );
      }
      return {
        text: undefined,
        also: repoChanges(name, gone, {}),
        message: `Remove component ${name}`,
        result: { files: Object.keys(gone.files).map((path) => componentFile(name, path)) },
      };
    });
    return { result };
  },
});
