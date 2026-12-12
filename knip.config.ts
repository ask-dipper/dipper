import type { KnipConfig } from "knip";

const config: KnipConfig = {
  workspaces: {
    // Cube loads fixtures/client/cube.js.
    // `pnpm agent:ask`, `pnpm jev:calibrate`, and `pnpm web` start theirs through stack/client.sh,
    // where knip can't see them. The coverage runner passes its preload to Bun on the command line.
    ".": {
      entry: [
        "fixtures/client/cube.js",
        "scripts/agent-ask.ts",
        "scripts/jev/main.ts",
        "scripts/test/coverage.ts",
      ],
      // Cube loads the file's default export itself.
      includeEntryExports: false,
    },
    // The Vite plugin discovers index.html's script, but not the separate MCP view.html.
    "packages/ui": { entry: ["src/client/view/main.ts"] },
    "packages/server": { entry: ["src/main.ts"] },
    "packages/*": {},
  },
  ignore: ["prototypes/**"],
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
