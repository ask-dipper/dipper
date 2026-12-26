// Browser-safe response schemas for custom app commands (app.custom.get, app.custom.check).
import {
  App,
  AppId,
  CUSTOM_APP_RUNTIME,
  CustomFilePath,
  CustomReview,
  CustomTableSchema,
  CUSTOM_CALCULATION,
} from "@dipper/contracts";
import Type, { type Static } from "typebox";
import { strict } from "../../strict.ts";

/** Full package read returned by app.custom.get (files, parsed tables, checks). */
export const CustomPackageView = Type.Object(
  {
    id: AppId,
    app: App,
    draft: Type.Boolean({ description: "True when read from the shared draft." }),
    files: Type.Record(CustomFilePath, Type.String(), strict),
    tables: Type.Array(CustomTableSchema),
    review: CustomReview,
    problems: Type.Array(Type.String()),
  },
  strict,
);
export type CustomPackageView = Static<typeof CustomPackageView>;

/** Automated pre-publish check report returned by app.custom.check. */
export const CustomCheckResult = Type.Object(
  {
    id: AppId,
    ok: Type.Boolean(),
    draft: Type.Boolean({ description: "True when checking the shared draft." }),
    problems: Type.Array(Type.String()),
    compiled: Type.Boolean({
      description:
        "Whether its code compiles. False with a problem when the code has an error. Otherwise notCompiled says why Dipper didn't try.",
    }),
    notCompiled: Type.Optional(
      Type.String({
        description:
          "Why Dipper didn't compile its code: another check failed first, or this process can't.",
      }),
    ),
    review: CustomReview,
  },
  strict,
);
export type CustomCheckResult = Static<typeof CustomCheckResult>;

/** Sandboxed HTML bundle returned by app.custom.bundle for an isolated iframe. */
export const CustomBundleResult = Type.Object(
  {
    id: AppId,
    draft: Type.Boolean({ description: "True when bundled from the shared draft." }),
    runtime: Type.Literal(CUSTOM_APP_RUNTIME),
    hash: Type.String(),
    scriptHash: Type.String({ description: "The hash of the page's one script." }),
    html: Type.String(),
  },
  strict,
);
export type CustomBundleResult = Static<typeof CustomBundleResult>;

/** The result returned by app.python.run (concept/custom-apps.md). */
export const CustomPythonResult = Type.Object(
  {
    label: Type.Literal(CUSTOM_CALCULATION),
    function: Type.String(),
    draft: Type.Boolean(),
    output: Type.Unknown(),
    printed: Type.String(),
    ms: Type.Integer({ minimum: 0 }),
  },
  strict,
);
export type CustomPythonResult = Static<typeof CustomPythonResult>;

/** Host-trusted confirmation summary returned by app.custom.action.preview. */
export const CustomActionPreview = Type.Object(
  {
    app: AppId,
    appTitle: Type.String(),
    command: Type.String(),
    summary: Type.String(),
    description: Type.String(),
    role: Type.Enum(["viewer", "editor", "developer"]),
    input: Type.Record(Type.String(), Type.Unknown()),
    /** The exact call, as the person reads it. */
    details: Type.String(),
    canApprove: Type.Boolean(),
    reason: Type.Optional(Type.String()),
  },
  strict,
);
export type CustomActionPreview = Static<typeof CustomActionPreview>;

/** Result of executing a confirmed Dipper command from a custom app. */
export const CustomActionRunResult = Type.Object(
  {
    command: Type.String(),
    result: Type.Unknown(),
  },
  strict,
);
export type CustomActionRunResult = Static<typeof CustomActionRunResult>;
