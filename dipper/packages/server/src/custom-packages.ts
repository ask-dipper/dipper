// Where each package custom code imports is installed (concept/custom-code.md). packages/app-kit
// installs every package on the list in @dipper/contracts, and no other package's copy is used.
import { realpathSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { packageOf, suppliedBy } from "@dipper/core";

const MOUNT = fileURLToPath(import.meta.resolve("@dipper/app-kit/mount"));
export const APP_KIT = join(dirname(MOUNT), "..");

/** The folder that holds every supplied package. */
export const SUPPLIED = join(APP_KIT, "node_modules");

/** The full Plotly build, which react-plotly.js asks for. The build Dipper installs has no eval. */
export const PLOTLY = "plotly.js/dist/plotly";

/** What the compiler imports to stop endless loops. Code can't import it by name. */
export const LOOP_GUARD = "@dipper/app-kit/loop-guard";

const SDK = fileURLToPath(import.meta.resolve("@dipper/app-kit/sdk"));

const SDK_FILES: Readonly<Record<string, string>> = {
  "@dipper/sdk": SDK,
  // What saved apps and components import it as.
  "@dipper/app-sdk": SDK,
  "@dipper/component-sdk": SDK,
  "@dipper/kit": fileURLToPath(import.meta.resolve("@dipper/app-kit/kit")),
  "@dipper/app-kit/mount": MOUNT,
  "@dipper/app-kit/mount-app": fileURLToPath(import.meta.resolve("@dipper/app-kit/mount-app")),
  [LOOP_GUARD]: fileURLToPath(import.meta.resolve("@dipper/app-kit/loop-guard")),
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
