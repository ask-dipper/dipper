// What app.custom.create and app.custom.edit take (concept/custom-apps.md).
import {
  AppId,
  CustomCapabilities,
  CustomEntryPath,
  CustomFilePath,
  Dataset,
  Instructions,
  Name,
} from "@dipper/contracts";
import Type, { type Static } from "typebox";
import { strict } from "../../strict.ts";
import { AppTitle } from "../drafts/schema.ts";

const Version = Type.Optional(
  Type.Integer({
    minimum: 0,
    description:
      "The draft's version you read, from app.get or app.draft.get, or 0 when the app had no draft. If the draft changed since, the change is refused as a conflict.",
  }),
);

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
export type CustomFilePatch = Static<typeof CustomFilePatch>;

const InlineFilesDescription =
  "Inline UTF-8 file contents keyed by package path (not local filesystem paths or file references).";

export const CreateCustomInput = Type.Object(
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
);
export type CreateCustomInput = Static<typeof CreateCustomInput>;

export const EditCustomInput = Type.Object(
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
    instructions: Type.Optional(
      Type.Union([Instructions, Type.Null()], {
        description:
          "How this app must be changed, replacing the whole text it had. Null removes it. Dipper follows it once it is published, and everyone who can open the app can read it.",
      }),
    ),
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
);
export type EditCustomInput = Static<typeof EditCustomInput>;
