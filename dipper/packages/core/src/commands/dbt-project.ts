// dbt.project.get and dbt.project.edit, and the project files' kind of the draft.* commands
// (concept/data-stack.md#the-projects-own-files): the client's macros, tests, dbt_project.yml, and
// packages.yml, changed as one shared draft that goes the way a model's does: Dipper Connectors' rules
// check as it is saved, dbt_check over the whole project, a preview, and a publish that builds.
import Type from "typebox";
import { readdir } from "node:fs/promises";
import { join } from "node:path";
import { Value } from "typebox/value";
import { defineCommand, type Context } from "../command.ts";
import { DBT_CHECKS, checksOf, dbtCheckOf, saveRuled } from "../dbt/draft-checks.ts";
import { actor, preparedProject } from "../loads/guard.ts";
import { LoadRun } from "../loads/run.ts";
import { withWaiting } from "../loads/waiting.ts";
import { Previewed } from "../dbt/previewed.ts";
import {
  mustBeSafe,
  PROJECT_DRAFT,
  ProjectDraftBody,
  ProjectFile,
  type ProjectDraft,
} from "../dbt/project.ts";
import { previewed, publishStep } from "../dbt/publish.ts";
import { RulesResult } from "../dbt/rules-check.ts";
import { PROJECT_DRAFTS } from "../dbt/stored.ts";
import { developerKept, type CheckedKind } from "../loads/draft-checks.ts";
import type { DraftStep } from "../drafts/kind.ts";
import { Replacements } from "../drafts/replacement.ts";
import { ReadVersion, Version } from "../drafts/schemas.ts";
import { storeOf } from "../drafts/store.ts";
import { hashOf, mustBeReadVersion, mustStillBe, replaced } from "../drafts/text-edit.ts";
import { PREVIEWED, readDraft, summaryOf } from "../drafts/versioned.ts";
import { CommandError, ifMissing } from "../errors.ts";
import { repoText } from "../repo/files.ts";
import { FOR_AUTHORS, FOR_DEVELOPERS, ONLY } from "./roles.ts";

const READER = { name: "the dbt project's files", readCommand: "dbt.project.get" };

/** Every file of the project a draft may hold, as main has them. */
async function publishedFiles(repoDir: string): Promise<string[]> {
  const under = async (folder: string) =>
    (await readdir(join(repoDir, folder), { recursive: true }).catch(ifMissing<string[]>([]))).map(
      (name) => `${folder}/${name}`,
    );
  const [macros, tests, own] = await Promise.all([
    under("transform/macros"),
    under("transform/tests"),
    Promise.all(
      ["transform/dbt_project.yml", "transform/packages.yml"].map(async (file) =>
        (await repoText(repoDir, file)) === undefined ? [] : [file],
      ),
    ),
  ]);
  return [...own.flat(), ...macros, ...tests]
    .filter((file) => Value.Check(ProjectFile, file))
    .toSorted();
}

export const dbtProjectCheck = defineCommand({
  name: "dbt.project.check",
  description:
    "Checks a prepared dbt project commit in scratch schemas without publishing it, for developers. Uses the current source settings and runs the project's model checks and tests. Returns the run, commit and scratch name.",
  guidance:
    "Use for a whole project prepared for review, not an open draft. Read projectCommit on Build models in load.list. Confirm that commit with the person first. If the commit changes, ask again. Follow the run with run.wait. A passing check does not publish it.",
  input: Type.Object(
    {
      commit: Type.String({
        pattern: "^[0-9a-f]{40}$",
        description: "The full projectCommit shown by load.list.",
      }),
    },
    { additionalProperties: false },
  ),
  output: Type.Object({ run: LoadRun, commit: Type.String(), name: Type.String() }),
  effects: "write",
  starts: "run",
  ...FOR_DEVELOPERS,
  run: async ({ commit }, context) => {
    const checks = checksOf(context);
    if ((await preparedProject(context)) !== commit) {
      throw new CommandError(
        "conflict",
        "That project is no longer ready to check. Read load.list for the current projectCommit on Build models.",
      );
    }
    const name = `project_${commit.slice(0, 20)}`;
    const started = await checks.start({ ref: commit, name, tags: actor(context) }, context.signal);
    const run = await withWaiting(context, started).catch(() => started);
    return { result: { run, commit, name } };
  },
});

export const dbtProjectGet = defineCommand({
  name: "dbt.project.get",
  description: `Lists the client's dbt macros, tests, dbt_project.yml, and packages.yml, with which of them the open draft changes. With file, returns that file's text as it is published and as the draft has it. ${ONLY} Read a file before changing it with dbt.project.edit. A model is read with dbt.get.`,
  input: Type.Object({ file: Type.Optional(ProjectFile) }, { additionalProperties: false }),
  output: Type.Object({
    files: Type.Array(
      Type.Object({
        file: Type.String({ description: "The file's path in the client repo." }),
        drafted: Type.Boolean({ description: "True when the open draft changes or adds it." }),
      }),
    ),
    published: Type.Optional(Type.String({ description: "The file's text now." })),
    draft: Type.Optional(Type.String({ description: "The file's text in the open draft." })),
    version: Type.Optional(Version),
  }),
  effects: "read",
  ...FOR_AUTHORS,
  example: { file: "transform/dbt_project.yml" },
  run: async ({ file }, context) => {
    const { draft, version } = await storeOf(PROJECT_DRAFTS.store(context)).get(PROJECT_DRAFT);
    const drafted = new Map(draft?.definition.files.map((each) => [each.file, each.text]));
    const names = new Set([...(await publishedFiles(context.repoDir)), ...drafted.keys()]);
    if (file !== undefined && !names.has(file)) {
      throw new CommandError("not_found", `The dbt project has no ${file}.`);
    }
    const [published, open] =
      file === undefined ? [] : [await repoText(context.repoDir, file), drafted.get(file)];
    return {
      result: {
        files: [...names]
          .filter((name) => file === undefined || name === file)
          .toSorted()
          .map((name) => ({ file: name, drafted: drafted.has(name) })),
        ...(published === undefined ? {} : { published }),
        ...(open === undefined ? {} : { draft: open }),
        ...(draft === undefined ? {} : { version }),
      },
    };
  },
});

/** The files a draft writes, refusing one that main changed after the draft took it. */
async function filesOf(context: Context, draft: ProjectDraft) {
  const files = await Promise.all(
    draft.files.map(async ({ file, base, text }) => {
      await mustStillBe(context.repoDir, { file, base }, READER);
      return { file, text };
    }),
  );
  return { files };
}

interface Asked {
  readonly file: string;
  readonly edits?: Parameters<typeof replaced>[1] | undefined;
  readonly text?: string | undefined;
}

/** The file's new text: replacements in what is there, or the whole text of a new file. */
function nextText({ file, edits, text }: Asked, now: string | undefined): string {
  if (now === undefined) {
    if (text === undefined) {
      throw new CommandError("not_found", `The dbt project has no ${file}. Give text to add it.`);
    }
    return text;
  }
  if (edits === undefined) {
    throw new CommandError(
      "invalid_input",
      `${file} is in the project already. Read it with dbt.project.get and give edits, so nothing in it is lost unseen.`,
    );
  }
  return replaced(now, edits, { readCommand: "dbt.project.get", target: file });
}

export const dbtProjectEdit = defineCommand({
  name: "dbt.project.edit",
  description: `Changes one of the client's dbt macros, tests, dbt_project.yml, or packages.yml, or adds a macro or test, in the one draft these files share. ${ONLY} edits replaces text that is in the file exactly once, in order; text is the whole of a new file. A macro is taken out by replacing its whole text with nothing. Nothing published changes: draft.check with kind dbt.project and name ${PROJECT_DRAFT} builds the whole project with it, then draft.preview and draft.publish. Where Dipper Connectors builds the project, its rules check runs as the draft is saved, and rules.fix says what to change. A macro returns SQL text only: one that runs SQL of its own, reads an environment variable, or decides where models are built is refused. A YAML file takes no new Jinja but a test's ref('model') or source('source', 'table'). The project's name, profile, databases, hooks, and grants stay as they are, and a package is added by its name and version on dbt's hub. A model, snapshot, or seed has its own commands.`,
  guidance:
    "Use when several models need the same SQL, a check no column test can say, or a project setting such as a folder's materialization. Read the file with dbt.project.get first, and ask before saving. Then check it with draft.check, since a macro can change every model that uses it.",
  input: Type.Object(
    {
      file: ProjectFile,
      edits: Type.Optional(Replacements),
      text: Type.Optional(
        Type.String({ minLength: 1, maxLength: 200_000, description: "A new file's whole text." }),
      ),
      description: Type.String({
        minLength: 1,
        maxLength: 500,
        description: "What the draft changes and why, in a sentence.",
      }),
      version: ReadVersion,
    },
    { additionalProperties: false },
  ),
  output: Type.Object({
    name: Type.String({ description: "The draft's name, for the draft.* commands." }),
    files: Type.Array(Type.String(), { description: "Every file the draft changes." }),
    version: Version,
    rules: Type.Optional(RulesResult),
  }),
  // Unlike a model's draft, a macro's reaches every model in a check, so the chat asks first.
  effects: "write",
  ...FOR_AUTHORS,
  example: {
    file: "transform/macros/net_of_tax.sql",
    text: "{% macro net_of_tax(amount) %}{{ amount }} / 1.2{% endmacro %}\n",
    description: "One rule for taking tax off an amount.",
  },
  run: async ({ description, version, ...ask }, context) => {
    const { file } = ask;
    const stored = await storeOf(PROJECT_DRAFTS.store(context)).get(PROJECT_DRAFT);
    const expected = mustBeReadVersion(stored, version, READER);
    const held = stored.draft?.definition.files ?? [];
    const open = held.find((each) => each.file === file);
    const published = await repoText(context.repoDir, file);
    const text = nextText(ask, open?.text ?? published);
    mustBeSafe(file, published, text);
    const base = published === undefined ? {} : { base: hashOf(published) };
    const changed = open === undefined ? { file, ...base, text } : { ...open, text };
    const draft = {
      description,
      files: [...held.filter((each) => each.file !== file), changed],
    };
    const { files } = await filesOf(context, draft);
    const saving = { name: PROJECT_DRAFT, files, draft, expected };
    const saved = await saveRuled(context, PROJECT_DRAFTS, saving);
    return { result: { name: PROJECT_DRAFT, files: files.map((each) => each.file), ...saved } };
  },
});

const projectPreview: DraftStep = {
  output: Type.Object({ project: Type.String(), ...Previewed.properties }),
  run: async ({ name }, context) => {
    const { definition, version } = await readDraft(PROJECT_DRAFTS, context, name);
    const { files } = await filesOf(context, definition);
    return { project: name, ...(await previewed(context, { name, version, files })) };
  },
};

/** The dbt project's own files, as the draft.* commands take their one draft. */
export const dbtProjectKind: CheckedKind = {
  ...developerKept({
    approval: {
      guidance: PREVIEWED,
      summary: summaryOf(PROJECT_DRAFTS, async ({ definition }) =>
        Promise.resolve(
          `Changes ${definition.files.map(({ file }) => file).join(", ")}, then builds the whole project.`,
        ),
      ),
    },
    drafts: PROJECT_DRAFTS,
    key: "project",
    singular: "dbt project files",
    plural: "dbt project files",
    Named: Type.Object({ project: Type.Literal(PROJECT_DRAFT) }, { additionalProperties: false }),
    Kept: Type.Object({ ...ProjectDraftBody.properties, version: Version }),
    checking: DBT_CHECKS,
  }),
  check: dbtCheckOf(PROJECT_DRAFTS, filesOf, {
    about: `The dbt project's own files, which share one draft named ${PROJECT_DRAFT}, are checked by building the whole project with them in a scratch namespace, with every test. Draft them with dbt.project.edit first.`,
    reading: "The dbt project files' check says how each model and test went with them.",
  }),
  preview: projectPreview,
  publish: publishStep({
    key: "project",
    drafts: PROJECT_DRAFTS,
    noun: "dbt project files",
    tag: "dipper/published-dbt-project",
    filesOf,
  }),
};
