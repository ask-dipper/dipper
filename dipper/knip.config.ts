import type { KnipConfig } from "knip";

const config: KnipConfig = {
  workspaces: {
    // Cube loads fixtures/client/cube.js.
    // `pnpm agent:ask`, `pnpm jev:calibrate`, `pnpm e2e`, `pnpm web`, and Pi extensions start
    // their entrypoints outside package.json scripts, where knip can't see them.
    ".": {
      entry: [
        "fixtures/client/cube.js",
        "scripts/agent-ask.ts",
        "scripts/jev/main.ts",
        "scripts/e2e/main.ts",
        ".pi/extensions/*.ts",
      ],
      // Cube loads the file's default export itself.
      includeEntryExports: false,
    },
    // The Vite plugin discovers index.html's script, but not the separate MCP view.html.
    "packages/ui": { entry: ["src/client/view/main.ts"] },
    "packages/server": { entry: ["src/main.ts"] },
    // Code people write for custom apps and components imports this package's exports and
    // dependencies. Dipper never does, so knip can't see their use. The `packages.ts` registry in
    // contracts is the list, and custom-packages.test.ts in server checks this package matches it.
    "packages/app-kit": { includeEntryExports: false, ignoreDependencies: [/.*/] },
    "packages/*": {},
  },
  // Dipper compiles and loads Acme's custom components while it runs, so nothing imports them.
  ignore: ["prototypes/**", "fixtures/client/apps/*/components/**"],
  // A package's index.ts exports only what another package imports. Without this, knip treats
  // everything an entry file exports as public and never reports it unused.
  includeEntryExports: true,
  // Vendored chart code keeps its upstream exports, even ones Dipper doesn't use.
  ignoreIssues: { "packages/ui/src/vendor/**": ["exports", "types"] },
  // Installed with Homebrew, not npm.
  ignoreBinaries: ["uv", "gitleaks"],
  // Python's type checker; scripts run it through `uv run` so the virtual environment is current.
  ignoreDependencies: ["pyright"],
};

export default config;
