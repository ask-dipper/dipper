// What compiles and checks custom code (concept/custom-code.md). Every surface this server runs
// commands for shares one, so the web app, chat, and MCP reuse the same compiled bundles.
import type { Context } from "@dipper/core";
import { createCustomBundler } from "./custom-bundler.ts";
import type { FontLoader } from "./custom-fonts.ts";
import { tokenNotes } from "./custom-tokens.ts";
import { checkCustomTypes } from "./custom-types.ts";

export interface CodeTools {
  readonly bundleCustomApp: NonNullable<Context["bundleCustomApp"]>;
  readonly checkCode: NonNullable<Context["checkCode"]>;
  readonly loadFonts: NonNullable<Context["loadFonts"]>;
}

export function codeToolsFor(fonts?: FontLoader): CodeTools {
  return {
    bundleCustomApp: createCustomBundler(undefined, { fonts }),
    checkCode: async (files) =>
      (await Promise.all([checkCustomTypes(files), tokenNotes(files)])).flat(),
    loadFonts: async (specs) => (fonts === undefined ? "" : fonts.loadCss(specs)),
  };
}

export const codeTools = codeToolsFor();
