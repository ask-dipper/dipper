// Import rules. Each layer rule from the spec arrives in the same commit as its package:
// surfaces (cli, ui, server, mcp-server) import only commands, and database drivers stay where Dipper keeps its own state. oxlint's fetch
// rule keeps Cube's HTTP calls in packages/core/src/cube/client.ts, and its import rule keeps Pi
// in packages/agent, since Pi's packages resolve to dist/, which this config skips.

import { builtinModules } from "node:module";

const NODE_BUILTINS = `^(node:.+|${builtinModules.join("|")})$`;
const UI = "^packages/ui/src/client";
const UI_TEST_OR_STORY = "[.](test|stories)[.]tsx?$";
const UI_SUPPORT = "^packages/ui/(test|stories|[.]storybook)/";

/** @type {import("dependency-cruiser").IConfiguration} */
export default {
  forbidden: [
    {
      name: "question-state-owns-document",
      comment: "All question changes go through the conversation's question state.",
      severity: "error",
      from: { pathNot: "^packages/agent/src/conversations/questions-state[.]ts$" },
      to: { path: "^packages/agent/src/conversations/questions-doc[.]ts$" },
    },
    {
      name: "surfaces-use-core-only",
      comment:
        "Surfaces are thin adapters over commands (concept/commands.md), so the CLI reaches " +
        "everything through @dipper/core and installs no packages of its own.",
      severity: "error",
      from: { path: "^packages/cli/", pathNot: "[.]test[.]ts$" },
      to: { path: "(^|/)node_modules/" },
    },
    {
      name: "no-circular",
      comment: "Import cycles hide the order code runs in and tie modules together.",
      severity: "error",
      from: {},
      to: { circular: true },
    },
    {
      name: "no-unresolvable",
      comment: "Every import resolves to a file or an installed package.",
      severity: "error",
      from: {},
      to: { couldNotResolve: true },
    },
    {
      name: "connector-library-boundary",
      comment:
        "Dipper uses only what Dipper Connectors publishes, read from the version a client runs, never " +
        "from its folder in this repo. scripts/checks/boundary.ts finds what isn't an import.",
      severity: "error",
      from: {},
      to: { path: "^[.][.]/" },
    },
    {
      name: "no-relative-import-across-packages",
      comment:
        "Import another package by its name, so its package.json exports decide what is public.",
      severity: "error",
      from: { path: "^packages/([^/]+)/" },
      to: { path: "^packages/", pathNot: "^packages/$1/", dependencyTypes: ["local"] },
    },
    {
      name: "no-deep-import",
      comment:
        "Another package is reached only through its entry points: src/index.ts, src/browser.ts, and @dipper/agent/testing.",
      severity: "error",
      from: { path: "^packages/([^/]+)/" },
      to: {
        path: "^packages/",
        pathNot: [
          "^packages/$1/",
          "^packages/[^/]+/src/(index|browser)[.]ts$",
          // Other packages' tests reach the faux agent through @dipper/agent/testing.
          "^packages/agent/src/test/scripted[.]ts$",
        ],
      },
    },
    {
      name: "browser-code-stays-node-free",
      comment:
        "Browser code, and everything it reaches, never imports Node's built-in modules, even for " +
        "types, so server code can't slip into the bundle.",
      severity: "error",
      from: {
        path: "^packages/(ui/src/client/|contracts/src/|(core|agent)/src/browser[.]ts$)",
        pathNot: "[.]test[.]tsx?$",
      },
      to: { path: NODE_BUILTINS, reachable: true },
    },
    {
      name: "contracts-have-no-workspace-dependencies",
      comment: "App contracts and their shared schemas are the inputs to core's runtime.",
      severity: "error",
      from: { path: "^packages/contracts/src/" },
      to: { path: "^packages/(?!contracts/)" },
    },
    {
      name: "pages-are-routes",
      comment: "Only the route table opens pages. Shared modules live outside pages/.",
      severity: "error",
      from: { pathNot: [`${UI}/(pages/|routes[.]tsx$)`, UI_TEST_OR_STORY, UI_SUPPORT] },
      to: { path: `${UI}/pages/` },
    },
    {
      name: "pages-stay-in-their-folder",
      comment: "A page can use its own parts, not another page's parts.",
      severity: "error",
      from: { path: `${UI}/pages/([^/]+)(/|$)`, pathNot: UI_TEST_OR_STORY },
      to: { path: `${UI}/pages/`, pathNot: `${UI}/pages/$1(/|$)` },
    },
    {
      name: "ui-primitives-stay-below-features",
      comment: "Shared UI cannot depend on the pages or features that use it.",
      severity: "error",
      from: {
        path: `${UI}/(charts|components|data|states|inputs|theme)/`,
        pathNot: UI_TEST_OR_STORY,
      },
      to: { path: `${UI}/(pages|shell|chat|library|hand-edits)/` },
    },
    {
      name: "component-primitives-stay-below-kinds",
      comment: "Tile kinds compose shared components and charts, not the other way around.",
      severity: "error",
      from: {
        path: `${UI}/components/`,
        pathNot: [`${UI}/components/kinds/`, UI_TEST_OR_STORY],
      },
      to: { path: `${UI}/components/kinds/` },
    },
    {
      name: "app-ops-stay-in-apps",
      comment:
        "apps/ops/ holds how an app's file changes. Code outside apps/ and drafts/ uses what " +
        "they export, so hubs and other features don't depend on an app's edit internals.",
      severity: "error",
      from: {
        path: "^packages/core/src/",
        pathNot: [
          "^packages/core/src/(apps|drafts)/",
          "^packages/core/src/browser[.]ts$",
          "^packages/core/src/commands/app-(ops|drafts)[.]ts$",
          "[.]test[.]ts$",
        ],
      },
      to: { path: "^packages/core/src/apps/ops/" },
    },
    {
      name: "commands-are-the-top-of-core",
      comment:
        "commands/ holds command definitions, which registry.ts lists and index.ts exports, and " +
        "context.ts opens the store of each kind of draft they register. The work they call " +
        "lives in the folder named for what it works on, so the gate every call passes through " +
        "loads no command, and a command's edit can't close a cycle.",
      severity: "error",
      from: {
        path: "^packages/core/src/",
        pathNot: [
          "^packages/core/src/commands/",
          "^packages/core/src/(registry|context|index)[.]ts$",
          "^packages/core/src/test/",
          "[.]test[.]ts$",
        ],
      },
      to: { path: "^packages/core/src/commands/" },
    },
    {
      name: "browser-code-uses-browser-entry",
      comment: "Browser code reaches @dipper/core only through @dipper/core/browser.",
      severity: "error",
      from: { path: "^packages/ui/src/client/" },
      to: { path: "^packages/core/src/index[.]ts$" },
    },
    {
      name: "database-drivers-stay-put",
      comment:
        "Dipper reads a client's data only through Cube (docs/cube-conventions.md). DuckDB runs " +
        "derived datasets in memory and keeps Home's mirror, and Postgres holds Dipper's own state: usage and sign-ins. " +
        "No other code opens a database, so none can read a warehouse directly.",
      severity: "error",
      from: {
        pathNot: [
          "^packages/core/src/db/",
          "^packages/core/src/derived/",
          "^packages/core/src/home/mirror/duckdb[.]ts$",
          "^packages/server/src/sign-in[.](stack[.]test[.])?ts$",
        ],
      },
      to: { path: "(^|/)node_modules/(@duckdb/|pg/)" },
    },
  ],
  options: {
    doNotFollow: { path: "node_modules" },
    // Built files, such as the page `pnpm tunnel` builds and what `storybook build` writes, as
    // oxlint.config.ts skips them too.
    exclude: { path: "^prototypes/|/dist/|/storybook-static/" },
    tsPreCompilationDeps: true,
    enhancedResolveOptions: {
      exportsFields: ["exports"],
      conditionNames: ["import", "node", "default"],
      extensions: [".ts", ".tsx", ".js", ".json"],
    },
  },
};
