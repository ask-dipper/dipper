// What compiles and checks custom code (concept/custom-code.md). Every surface this server runs
// commands for shares one, so the web app, chat, and MCP reuse the same compiled bundles.
import type { Context } from "@dipper/core";
import { createCustomBundler } from "./custom-bundler.ts";
import { tokenNotes } from "./custom-tokens.ts";
import { checkCustomTypes } from "./custom-types.ts";

export const codeTools: Required<Pick<Context, "bundleCustomApp" | "checkCode">> = {
  bundleCustomApp: createCustomBundler(),
  checkCode: async (files) =>
    (await Promise.all([checkCustomTypes(files), tokenNotes(files)])).flat(),
};
