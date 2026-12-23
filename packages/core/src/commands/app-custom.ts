// Commands for creating, editing, reading, and checking custom apps (concept/custom-apps.md).
// Draft viewing, discarding, publishing, history, and restore use the shared app.* commands.
import {
  AppId,
  CustomCapabilities,
  CustomEntryPath,
  CustomFilePath,
  Dataset,
  DatasetResult,
  Name,
} from "@dipper/contracts";
import Type from "typebox";
import { bundleCustomPackage } from "../apps/custom/bundle.ts";
import {
  checkCustomPackage,
  createCustomAppDraft,
  editCustomAppDraft,
  readCustomPackage,
} from "../apps/custom/draft.ts";
import { runCustomPython } from "../apps/custom/python.ts";
import { runCustomAppDataset, runCustomAppQuery } from "../apps/custom/read.ts";
import {
  CustomBundleResult,
  CustomCheckResult,
  CustomPackageView,
  CustomPythonResult,
} from "../apps/custom/schema.ts";
import { InputValues } from "../apps/inputs.ts";
import { FromDraft } from "../apps/drafts/draft.ts";
import { CreatedApp, EditedApp } from "../apps/drafts/schema.ts";
import { defineCommand, type Context } from "../command.ts";
import { QueryInput, QueryResult } from "../cube/schema.ts";
import { strict } from "../strict.ts";
import { pathOf } from "../web/view.ts";
import { AppTitle } from "./app-drafts.ts";

const Version = Type.Optional(
  Type.Integer({
    minimum: 0,
    description:
      "The draft's version you read, from app.get or app.draft.get, or 0 when the app had no draft. If the draft changed since, the change is refused as a conflict.",
  }),
);

function withLink(
  { pagesUrl }: Context,
  view: Awaited<ReturnType<typeof createCustomAppDraft>>,
): EditedApp {
  const path = pathOf({ page: "app", app: view.id });
  return pagesUrl === undefined ? { ...view, path } : { ...view, path, url: pagesUrl + path };
}

const CustomFilePatch = Type.Object(
  {
    path: CustomFilePath,
    find: Type.String({ minLength: 1, description: "Exact text to locate in the file." }),
    replace: Type.String({ description: "Replacement text (empty string to delete)." }),
    all: Type.Optional(
      Type.Boolean({
        description: "Replace every occurrence. Default false requires one unique match.",
      }),
    ),
  },
  strict,
);

const InlineFilesDescription =
  "Inline UTF-8 file contents keyed by package path (not local filesystem paths or file references).";

export const appCustomCreate = defineCommand({
  name: "app.custom.create",
  summary: "Creates a new custom app in a private draft with starter code and capabilities.",
  example: { app: "retention-crm", title: "Retention CRM" },
  description:
    "Creates a custom app in a private draft owned by the caller, with a pinned runtime, entry file, optional datasets, capabilities, and inline UTF-8 package files under src/, functions/, tables/, and tests/. Only its owner and admins see it until shared with app.set after app.publish. An id already taken by an app or draft is a conflict.",
  input: Type.Object(
    {
      app: AppId,
      title: AppTitle,
      entry: Type.Optional(CustomEntryPath),
      capabilities: Type.Optional(CustomCapabilities),
      datasets: Type.Optional(Type.Record(Name, Dataset, strict)),
      files: Type.Optional(
        Type.Record(CustomFilePath, Type.String(), {
          ...strict,
          description: InlineFilesDescription,
        }),
      ),
    },
    strict,
  ),
  output: CreatedApp,
  effects: "write",
  draft: true,
  mcp: "developer",
  role: "editor",
  run: async (input, context) => {
    const view = await createCustomAppDraft(context, input);
    const next: CreatedApp["next"] = { command: "app.draft.get", input: { app: input.app } };
    return { result: { ...withLink(context, view), next } };
  },
});

export const appCustomEdit = defineCommand({
  name: "app.custom.edit",
  summary: "Edits a custom app's files, capabilities, or datasets in its shared draft.",
  example: {
    app: "retention-crm",
    summary: "Update main component",
    files: { "src/App.tsx": "export default function App() { return <main>Hello</main>; }\n" },
  },
  description:
    "Changes a custom app's shared draft atomically: write or remove inline UTF-8 package files under src/, functions/, tables/, and tests/ (pass null to remove a file), apply targeted search-and-replace edits via patches without resending whole files, update declared capabilities or datasets, or change the entry point. Starts a draft from the published package if none exists. Any editor who can see the app can edit it unless locked. Viewers keep seeing the published app until app.publish.",
  input: Type.Object(
    {
      app: AppId,
      version: Version,
      summary: Type.Optional(
        Type.String({
          minLength: 1,
          maxLength: 120,
          description: "Short summary of this change for Review and the publish commit message.",
        }),
      ),
      entry: Type.Optional(CustomEntryPath),
      capabilities: Type.Optional(CustomCapabilities),
      datasets: Type.Optional(Type.Record(Name, Type.Union([Dataset, Type.Null()]), strict)),
      files: Type.Optional(
        Type.Record(CustomFilePath, Type.Union([Type.String(), Type.Null()]), {
          ...strict,
          description: `${InlineFilesDescription} Pass null to delete a file. For small changes to large files, prefer patches.`,
        }),
      ),
      patches: Type.Optional(
        Type.Array(CustomFilePatch, {
          minItems: 1,
          maxItems: 50,
          description:
            "Targeted search-and-replace edits on existing files so you don't need to resend whole files inline.",
        }),
      ),
    },
    strict,
  ),
  output: EditedApp,
  effects: "write",
  draft: true,
  mcp: "developer",
  role: "editor",
  run: async (input, context) => ({
    result: withLink(context, await editCustomAppDraft(context, input)),
  }),
});

export const appCustomGet = defineCommand({
  name: "app.custom.get",
  summary: "Reads a custom app's package files, table schemas, and static checks.",
  example: { app: "retention-crm" },
  description:
    "Returns a custom app's manifest, package files under src/, functions/, tables/, and tests/, parsed operational table schemas, and static checks. Reads the published app by default, or the shared draft with draft: true for editors.",
  input: Type.Object(
    {
      app: AppId,
      draft: FromDraft,
      paths: Type.Optional(
        Type.Array(CustomFilePath, {
          minItems: 1,
          uniqueItems: true,
          description: "Limit returned files to these paths. All files when omitted.",
        }),
      ),
    },
    strict,
  ),
  output: CustomPackageView,
  effects: "read",
  mcp: "developer",
  role: "viewer",
  run: async ({ app, draft, paths }, context) => ({
    result: await readCustomPackage(context, app, draft, paths),
  }),
});

export const appCustomCheck = defineCommand({
  name: "app.custom.check",
  summary:
    "Runs pre-publish safety, capability, migration, Cube, and compile checks on a custom app.",
  example: { app: "retention-crm", draft: true },
  description:
    "Checks a custom app's entry point, curated library imports, sandbox safety rules, declared capabilities, additive-only table migrations, and Cube model references, then compiles its code. Where Dipper can't compile, compiled is false and notCompiled says why, so the code itself is unchecked. Pass draft: true to verify a draft before calling app.publish.",
  input: Type.Object({ app: AppId, draft: FromDraft }, strict),
  output: CustomCheckResult,
  effects: "read",
  mcp: "developer",
  role: "viewer",
  run: async ({ app, draft }, context) => ({
    result: await checkCustomPackage(context, app, draft),
  }),
});

export const appCustomBundle = defineCommand({
  name: "app.custom.bundle",
  summary: "Compiles a custom app into a strict-CSP HTML document for its sandboxed iframe.",
  description:
    "Compiles a custom app against Dipper's curated library catalog and returns a self-contained HTML document with a strict no-network Content Security Policy for rendering inside an isolated iframe.",
  input: Type.Object({ app: AppId, draft: FromDraft }, strict),
  output: CustomBundleResult,
  effects: "read",
  mcp: false,
  agent: false,
  role: "viewer",
  run: async ({ app, draft }, context) => ({
    result: await bundleCustomPackage(context, app, draft),
  }),
});

export const appCustomDataset = defineCommand({
  name: "app.custom.dataset",
  summary: "Runs a declared dataset for a custom app with the viewer's permissions.",
  description:
    "Runs a dataset listed in the custom app's capabilities.datasets using the signed-in person's groups, row policies, and scopes.",
  input: Type.Object(
    { app: AppId, dataset: Name, inputs: Type.Optional(InputValues), draft: FromDraft },
    strict,
  ),
  output: DatasetResult,
  effects: "read",
  mcp: false,
  agent: false,
  role: "viewer",
  run: async (input, context) => runCustomAppDataset(context, input),
});

export const appCustomQuery = defineCommand({
  name: "app.custom.query",
  summary: "Runs a capability-scoped Cube query for a custom app with the viewer's permissions.",
  description:
    "Runs an ad-hoc Cube query whose members are all listed in the custom app's capabilities.queries, enforced with the signed-in person's groups, row policies, and scopes.",
  input: Type.Object({ app: AppId, query: QueryInput, draft: FromDraft }, strict),
  output: QueryResult,
  effects: "read",
  mcp: false,
  agent: false,
  role: "viewer",
  run: async (input, context) => runCustomAppQuery(context, input),
});

export const appPythonRun = defineCommand({
  name: "app.python.run",
  summary: "Runs a declared on-demand Python function for a custom app in the sandbox.",
  description:
    "Executes functions/<name>.py declared in a custom app's capabilities.functions inside Dipper's isolated, no-network Python container with bounded JSON I/O and AbortSignal cancellation. Always returns Analysis, never governed metrics.",
  input: Type.Object(
    {
      app: AppId,
      fn: Type.String({
        minLength: 1,
        maxLength: 96,
        description:
          "Function name (e.g. simulate_winback) or path (functions/simulate_winback.py).",
      }),
      input: Type.Optional(
        Type.Unknown({ description: "JSON-serializable input passed to run(input)." }),
      ),
      draft: FromDraft,
    },
    strict,
  ),
  output: CustomPythonResult,
  effects: "read",
  mcp: false,
  agent: false,
  role: "viewer",
  run: async (input, context) => ({ result: await runCustomPython(context, input) }),
});
