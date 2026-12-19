// Browser-safe response schemas for custom app commands (app.custom.get, app.custom.check).
import {
  App,
  AppId,
  CUSTOM_APP_RUNTIME,
  CustomFilePath,
  CustomReview,
  CustomTableSchema,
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
    html: Type.String(),
  },
  strict,
);
export type CustomBundleResult = Static<typeof CustomBundleResult>;
