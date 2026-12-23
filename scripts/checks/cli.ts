// Everything Dipper does is a command the CLI offers, and its other surfaces are on top of those
// commands (concept/commands.md). This finds what isn't: a command the CLI leaves out, a route or a
// page's call no command stands behind, a change made outside a command, a result only a page works
// out, a setting no command changes, and a refusal that sends someone elsewhere. cli-exceptions.json
// lists what is left, each with its reason. It only shrinks: `pnpm fix` drops what it no longer needs.
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { commands, commandsOn } from "@dipper/core";
import { ROUTES } from "@dipper/server/routes";
import { browserProblems } from "./cli/browser.ts";
import { changeProblems, readProblems } from "./cli/changes.ts";
import { drawingProblems } from "./cli/drawing.ts";
import {
  compareExceptions,
  parseExceptions,
  tightenedExceptions,
  type Found,
  type Problems,
} from "./cli/exceptions.ts";
import { refusalProblems } from "./cli/refusals.ts";
import { mountedRoutes, routeProblems } from "./cli/routes.ts";
import { settingProblems, settingsRead, settingsServed } from "./cli/settings.ts";
import { inPackages, shippedSources, treeOf } from "./cli/tree.ts";
import { report, ROOT } from "./files.ts";

const FILE = resolve(ROOT, "cli-exceptions.json");

/** The ways the CLI reaches a workspace when it may write: in process, on the server's machine, signed in. */
const WAYS = ["process", "operator", "signin"] as const;

/** Commands the CLI doesn't offer in every one of these ways. */
export function commandProblems(
  all: readonly { readonly name: string }[],
  ways: readonly (readonly { readonly name: string }[])[],
): Problems {
  const offered = ways.map((each) => new Set(each.map(({ name }) => name)));
  return new Map(
    all
      .filter(({ name }) => !offered.every((names) => names.has(name)))
      .map(({ name }) => [name, `The CLI doesn't offer ${name}. Every command runs from the CLI.`]),
  );
}

async function findProblems(): Promise<Found> {
  const sources = [...shippedSources()].filter(([file]) => !inPackages(file, ["charts"]));
  const page = ([file]: readonly [string, string]): boolean => inPackages(file, ["ui"]);
  // The page's code stands alone, so nothing resolves its hundreds of components.
  const tree = treeOf(new Map(sources.filter((each) => !page(each))));
  const pages = treeOf(new Map(sources.filter(page)));
  const names = new Set(commands.map(({ name }) => name));
  return {
    commands: commandProblems(
      commands,
      WAYS.map((via) => commandsOn({ name: "cli", via, scope: "write" })),
    ),
    routes: routeProblems(mountedRoutes(tree), ROUTES, names),
    browser: browserProblems(pages, Object.keys(ROUTES)),
    changes: new Map([...changeProblems(tree), ...readProblems(tree)]),
    drawing: drawingProblems(tree),
    settings: settingProblems(settingsRead(tree), await settingsServed()),
    refusals: refusalProblems(tree),
  };
}

if (import.meta.main) {
  const parsed: unknown = JSON.parse(readFileSync(FILE, "utf8"));
  const exceptions = parseExceptions(parsed);
  const found = await findProblems();
  if (process.argv.includes("--tighten")) {
    writeFileSync(FILE, `${JSON.stringify(tightenedExceptions(found, exceptions), null, 2)}\n`);
  } else {
    report("cli", compareExceptions(found, exceptions));
  }
}
