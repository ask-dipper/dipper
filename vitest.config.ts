import { globSync, readFileSync } from "node:fs";
import { defineConfig } from "vitest/config";

/** Where unit tests live, and what no test run collects. */
const UNIT = ["**/*.test.{ts,tsx}"];
const IGNORED = ["**/node_modules/**", "prototypes/**", ".worktrees/**", ".claude/worktrees/**"];

/**
 * Unit tests that replace a module (vi.mock and its kin). Every other Node unit test file shares a
 * worker, and the modules it has loaded, with the files that ran before it in that worker, which
 * saves loading every module again for each file. A replaced module would stay replaced inside the
 * modules that imported it, for the files that come after, so a file that replaces one runs in a
 * worker of its own.
 */
const REPLACES_MODULE =
  /\bvi\.(mock|doMock|unmock|doUnmock|resetModules|importActual|importMock)\(/;
/**
 * Unit tests that run in happy-dom. They run in a project of their own, so the Node tests keep
 * sharing workers without switching between Node and happy-dom.
 */
const USES_HAPPY_DOM = /@vitest-environment\s+happy-dom\b/;
const UNIT_FILES = globSync(UNIT, { exclude: [...IGNORED, "**/*.stack.test.ts"] }).map((file) => ({
  file,
  text: readFileSync(file, "utf8"),
}));
/**
 * Unit tests that hold a chat with the agent (packages/agent/src/test). Each opens a chat on a
 * client repo of its own, and many draft and publish, which commits to it. On CI's runners such a
 * test takes 2 to 5 seconds, so they run in a project of their own with a wider limit, and every
 * other unit test keeps the 5 seconds.
 */
const HOLDS_CHAT = /\b(openChat|watchedChat|testAgent)\(/;
const CHAT_TIMEOUT_MS = 15_000;
const OWN_WORKER = UNIT_FILES.filter(({ text }) => REPLACES_MODULE.test(text)).map(
  ({ file }) => file,
);
const UNIT_DOM = UNIT_FILES.filter(
  ({ text }) => !REPLACES_MODULE.test(text) && USES_HAPPY_DOM.test(text),
).map(({ file }) => file);
const UNIT_CHAT = UNIT_FILES.filter(
  ({ text }) => !REPLACES_MODULE.test(text) && !USES_HAPPY_DOM.test(text) && HOLDS_CHAT.test(text),
).map(({ file }) => file);

/** Stack tests that change Acme's own repo, which Cube reads its model from. */
const STACK_WRITES = ["**/*-writes.stack.test.ts"];

/** How long a stack test or its hook may take, as each waits on Cube in Docker. */
const STACK_TIMEOUT_MS = 30_000;

const COVERAGE_THRESHOLDS = {
  lines: 80,
  branches: 80,
  functions: 80,
  statements: 80,
  "packages/charts/src/**/*.{ts,tsx}": {
    lines: 75,
    branches: 60,
    functions: 80,
    statements: 75,
  },
};

const PROJECTS = [
  {
    extends: true as const,
    test: {
      name: "unit",
      include: UNIT,
      exclude: [...IGNORED, "**/*.stack.test.ts", ...OWN_WORKER, ...UNIT_DOM, ...UNIT_CHAT],
      // Files share workers. vitest.setup.ts puts back what a file may leave behind.
      isolate: false,
    },
  },
  {
    extends: true as const,
    test: {
      name: "unit-chat",
      include: UNIT_CHAT,
      // These share workers among themselves, as the unit project's files do.
      isolate: false,
      testTimeout: CHAT_TIMEOUT_MS,
    },
  },
  {
    extends: true as const,
    test: {
      name: "unit-dom",
      // Component and browser tests (`// @vitest-environment happy-dom`).
      environment: "happy-dom",
      include: UNIT_DOM,
      // Each file gets a fresh window and fresh modules. Shared, a file inherits the storage, the
      // address, module state such as the theme, and lazily loaded modules of the files before it,
      // and tests fail depending on which files ran first in the worker.
    },
  },
  {
    extends: true as const,
    test: { name: "unit-own-worker", include: OWN_WORKER },
  },
  {
    // Tests against the local stack in Docker (compose.yaml). `pnpm test:stack` runs them,
    // side by side. Each waits on Cube, which a busy machine slows well past 5 seconds.
    extends: true as const,
    test: {
      name: "stack",
      include: ["**/*.stack.test.ts"],
      exclude: STACK_WRITES,
      testTimeout: STACK_TIMEOUT_MS,
      hookTimeout: STACK_TIMEOUT_MS,
    },
  },
  {
    // Stack tests that commit to the run's copy of Acme, which Cube compiles
    // again on each change. They run one file at a time, after the others: two at once would
    // race for the repo's last commit, and a recompile slows every query running beside it.
    extends: true as const,
    test: {
      name: "stack-writes",
      include: STACK_WRITES,
      fileParallelism: false,
      sequence: { groupOrder: 1 },
      testTimeout: STACK_TIMEOUT_MS,
      hookTimeout: STACK_TIMEOUT_MS,
    },
  },
];

// Tests run in 3 workers, however they are started. Each worker loads the modules again and holds
// about 1 GB, so more workers leave a laptop too slow to use. `pnpm check` runs one check at a time
// for the same reason. CI passes its own `--maxWorkers`.
export default defineConfig(({ mode }) => ({
  test: {
    // A focused test (.only) fails the run here too, not only in CI.
    allowOnly: false,
    maxWorkers: 3,
    // `pnpm check:test` runs only the tests that a change since main can affect
    // (scripts/checks/unit-test.ts), and only CI runs every test. By default a change to
    // package.json would select every test, which a laptop must never run, so no file does.
    forceRerunTriggers: [],
    // A worker may hold 2 GB of JavaScript memory, twice what a full run needs. Without a limit,
    // Node lets a runaway worker grow to about 4 GB and keep running, and four of them once took
    // 15 GB from a 24 GB laptop. With it, the worker fails at once and the run reports it.
    execArgv: ["--max-old-space-size=2048"],
    // Each client has its own time zone, so tests run in one with daylight saving time, not UTC.
    env: { TZ: "America/New_York" },
    // Tests run offline: only connections to this machine are allowed. A component test's
    // rendered tree is unmounted after each test.
    setupFiles: ["./vitest.setup.ts", "./packages/ui/test/client/setup.ts"],
    // Before each test, vi.spyOn spies and vi.stubGlobal globals go back to the real thing, so no
    // test file restores them itself. A vi.fn keeps its implementation, and only its calls clear.
    restoreMocks: true,
    unstubGlobals: true,
    unstubEnvs: true,
    // .worktrees and .claude/worktrees hold other checkouts of this repo, each tested on its own.
    exclude: IGNORED,
    // CI measures what the unit tests run and fails below 80% on any measure.
    coverage: {
      provider: "v8",
      include: ["packages/*/src/**/*.{ts,tsx}", "scripts/**/*.ts"],
      exclude: ["**/*.test.{ts,tsx}", "**/vendor/**", "**/*.stories.tsx"],
      reporter: ["text-summary", "json-summary"],
      // CI enforces these on the merged report, not on each third of the suite.
      ...(mode === "shard" ? {} : { thresholds: COVERAGE_THRESHOLDS }),
    },
    projects: PROJECTS,
  },
}));
