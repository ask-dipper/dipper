// Where each package custom code imports is installed (concept/custom-code.md). packages/app-kit
// installs every package on the list in @dipper/contracts, and no other package's copy is used.
import { realpathSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { packageOf, suppliedBy } from "@dipper/core";

const APP_KIT = fileURLToPath(new URL("../../app-kit/", import.meta.url));

/** The folder that holds every supplied package. */
export const SUPPLIED = join(APP_KIT, "node_modules");

/** The full Plotly build, which react-plotly.js asks for. The build Dipper installs has no eval. */
export const PLOTLY = "plotly.js/dist/plotly";

const SDK_FILES: Readonly<Record<string, string>> = {
  "@dipper/component-sdk": join(APP_KIT, "src/component-sdk.ts"),
  "@dipper/kit": join(APP_KIT, "src/kit.tsx"),
  "@dipper/app-kit/mount": join(APP_KIT, "src/mount.tsx"),
};

/** The file behind one of Dipper's own modules, or undefined for any other. */
export const sdkFile = (specifier: string): string | undefined =>
  Object.hasOwn(SDK_FILES, specifier) ? SDK_FILES[specifier] : undefined;

/**
 * A file beside the package's own dependencies, to resolve a specifier from. A package that comes
 * with another, such as d3-scale with d3, is installed beside that one.
 */
export function resolvesFrom(specifier: string): string {
  const parent = suppliedBy(specifier);
  return parent === undefined || parent === packageOf(specifier)
    ? join(APP_KIT, "package.json")
    : join(realpathSync(join(SUPPLIED, parent)), "package.json");
}

/** The node_modules folder a package's own dependencies are linked in. */
export function besideOf(name: string): string {
  const folder = realpathSync(join(SUPPLIED, name));
  return name.startsWith("@") ? dirname(dirname(folder)) : dirname(folder);
}
