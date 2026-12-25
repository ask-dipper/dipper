// Lint for the whole repo, with oxlint and its type-aware rules (oxlint-tsgolint, which reads types
// with TypeScript 7). `pnpm check:lint` runs it; `pnpm fix` applies its safe fixes. Dipper's own
// rules are in scripts/lint/rules.ts.
import { defineConfig, type DummyRuleMap } from "oxlint";

// Settings are read once, at startup, by one config module (CONCEPT.md). Scattered reads are where
// secrets leak and hidden defaults appear.
const NO_ENV = {
  object: "process",
  property: "env",
  message: "Read settings through the config module.",
};
// Only the CLI and the server's logger write to the terminal. no-console covers console, and
// this covers writing to the streams directly.
const NO_STREAMS = ["stdout", "stderr"].map((property) => ({
  object: "process",
  property,
  message: "Only the CLI and the server's logger write to the terminal.",
}));

const NO_ENV_IMPORTS = ["process", "node:process"].map((name) => ({
  name,
  importNames: ["env"],
  message: "Read settings through the config module.",
}));
// Pi Durable is experimental, so its imports stay behind one adapter layer, packages/agent
// (concept/agent-runtime.md#constraints).
const NO_PI = {
  group: ["@earendil-works/*"],
  message: "Only packages/agent imports Pi. Use @dipper/agent.",
};
// Test helpers that import bun:test live in a test/ folder or a test file, so source code never
// loads the test runner.
const NO_BUN_TEST = { name: "bun:test", message: "Move test helpers into a test/ folder." };

/**
 * The rules of ESLint's recommended set, typescript-eslint's strict and stylistic type-checked
 * sets, and eslint-comments' recommended set, as oxlint names them.
 */
const PRESETS: DummyRuleMap = {
  "constructor-super": "error",
  "for-direction": "error",
  "getter-return": "error",
  "no-async-promise-executor": "error",
  "no-case-declarations": "error",
  "no-class-assign": "error",
  "no-compare-neg-zero": "error",
  "no-cond-assign": "error",
  "no-const-assign": "error",
  "no-constant-binary-expression": "error",
  "no-constant-condition": "error",
  "no-control-regex": "error",
  "no-debugger": "error",
  "no-delete-var": "error",
  "no-dupe-class-members": "error",
  "no-dupe-else-if": "error",
  "no-dupe-keys": "error",
  "no-duplicate-case": "error",
  "no-empty": "error",
  "no-empty-character-class": "error",
  "no-empty-pattern": "error",
  "no-empty-static-block": "error",
  "no-ex-assign": "error",
  "no-extra-boolean-cast": "error",
  "no-fallthrough": "error",
  "no-func-assign": "error",
  "no-global-assign": "error",
  "no-import-assign": "error",
  "no-invalid-regexp": "error",
  "no-irregular-whitespace": "error",
  "no-loss-of-precision": "error",
  "no-misleading-character-class": "error",
  "no-new-native-nonconstructor": "error",
  "no-nonoctal-decimal-escape": "error",
  "no-obj-calls": "error",
  "no-prototype-builtins": "error",
  "no-redeclare": "error",
  "no-regex-spaces": "error",
  "no-self-assign": "error",
  "no-setter-return": "error",
  "no-shadow-restricted-names": "error",
  "no-sparse-arrays": "error",
  "no-this-before-super": "error",
  "no-unassigned-vars": "error",
  "no-undef": "error",
  "no-unexpected-multiline": "error",
  "no-unreachable": "error",
  "no-unsafe-finally": "error",
  "no-unsafe-negation": "error",
  "no-unsafe-optional-chaining": "error",
  "no-unused-labels": "error",
  "no-unused-private-class-members": "error",
  "no-useless-assignment": "error",
  "no-useless-backreference": "error",
  "no-useless-catch": "error",
  "no-useless-escape": "error",
  "no-with": "error",
  "preserve-caught-error": "error",
  "require-yield": "error",
  "use-isnan": "error",
  "valid-typeof": "error",
  "no-array-constructor": "error",
  "no-unused-expressions": "error",
  "no-useless-constructor": "error",
  "no-empty-function": "error",
  "@eslint-community/eslint-comments/disable-enable-pair": "error",
  "@eslint-community/eslint-comments/no-aggregating-enable": "error",
  "@eslint-community/eslint-comments/no-duplicate-disable": "error",
  "@eslint-community/eslint-comments/no-unlimited-disable": "error",
  "@eslint-community/eslint-comments/no-unused-enable": "error",
  "typescript/await-thenable": "error",
  "typescript/ban-ts-comment": [
    "error",
    {
      minimumDescriptionLength: 10,
    },
  ],
  "typescript/no-array-delete": "error",
  "typescript/no-base-to-string": "error",
  "typescript/no-confusing-void-expression": "error",
  "typescript/no-deprecated": "error",
  "typescript/no-duplicate-enum-values": "error",
  "typescript/no-duplicate-type-constituents": "error",
  "typescript/no-dynamic-delete": "error",
  "typescript/no-empty-object-type": "error",
  "typescript/no-explicit-any": "error",
  "typescript/no-extra-non-null-assertion": "error",
  "typescript/no-extraneous-class": "error",
  "typescript/no-floating-promises": "error",
  "typescript/no-for-in-array": "error",
  "typescript/no-generated-empty-object-type": "error",
  "typescript/no-implied-eval": "error",
  "typescript/no-invalid-void-type": "error",
  "typescript/no-meaningless-void-operator": "error",
  "typescript/no-misused-new": "error",
  "typescript/no-misused-promises": "error",
  "typescript/no-misused-spread": "error",
  "typescript/no-mixed-enums": "error",
  "typescript/no-namespace": "error",
  "typescript/no-non-null-asserted-nullish-coalescing": "error",
  "typescript/no-non-null-asserted-optional-chain": "error",
  "typescript/no-non-null-assertion": "error",
  "typescript/no-redundant-type-constituents": "error",
  "typescript/no-require-imports": "error",
  "typescript/no-this-alias": "error",
  "typescript/no-unnecessary-boolean-literal-compare": "error",
  "typescript/no-unnecessary-condition": "error",
  "typescript/no-unnecessary-template-expression": "error",
  "typescript/no-unnecessary-type-arguments": "error",
  "typescript/no-unnecessary-type-assertion": "error",
  "typescript/no-unnecessary-type-constraint": "error",
  "typescript/no-unnecessary-type-conversion": "error",
  "typescript/no-unnecessary-type-parameters": "error",
  "typescript/no-unsafe-argument": "error",
  "typescript/no-unsafe-assignment": "error",
  "typescript/no-unsafe-call": "error",
  "typescript/no-unsafe-declaration-merging": "error",
  "typescript/no-unsafe-enum-assignment": "error",
  "typescript/no-unsafe-enum-comparison": "error",
  "typescript/no-unsafe-function-type": "error",
  "typescript/no-unsafe-member-access": "error",
  "typescript/no-unsafe-return": "error",
  "typescript/no-unsafe-unary-minus": "error",
  "typescript/no-useless-default-assignment": "error",
  "typescript/no-wrapper-object-types": "error",
  "typescript/only-throw-error": "error",
  "typescript/prefer-as-const": "error",
  "typescript/prefer-literal-enum-member": "error",
  "typescript/prefer-namespace-keyword": "error",
  "typescript/prefer-promise-reject-errors": "error",
  "typescript/prefer-reduce-type-parameter": "error",
  "typescript/prefer-return-this-type": "error",
  "typescript/related-getter-setter-pairs": "error",
  "typescript/require-await": "error",
  "typescript/restrict-plus-operands": [
    "error",
    {
      allowAny: false,
      allowBoolean: false,
      allowNullish: false,
      allowNumberAndString: false,
      allowRegExp: false,
    },
  ],
  "typescript/restrict-template-expressions": [
    "error",
    {
      allowAny: false,
      allowBoolean: false,
      allowNever: false,
      allowNullish: false,
      allowNumber: false,
      allowRegExp: false,
    },
  ],
  "typescript/return-await": ["error", "error-handling-correctness-only"],
  "typescript/triple-slash-reference": "error",
  "typescript/unbound-method": "error",
  "typescript/unified-signatures": "error",
  "typescript/use-unknown-in-catch-callback-variable": "error",
  "typescript/adjacent-overload-signatures": "error",
  "typescript/array-type": "error",
  "typescript/ban-tslint-comment": "error",
  "typescript/class-literal-property-style": "error",
  "typescript/consistent-generic-constructors": "error",
  "typescript/consistent-indexed-object-style": "error",
  "typescript/consistent-type-definitions": "error",
  "typescript/no-confusing-non-null-assertion": "error",
  "typescript/no-inferrable-types": "error",
  "typescript/non-nullable-type-assertion-style": "error",
  "typescript/prefer-find": "error",
  "typescript/prefer-for-of": "error",
  "typescript/prefer-function-type": "error",
  "typescript/prefer-includes": "error",
  "typescript/prefer-nullish-coalescing": "error",
  "typescript/prefer-regexp-exec": "error",
  "typescript/prefer-string-starts-ends-with": "error",
};

/** What typescript-eslint's sets switch off in TypeScript files, which TypeScript checks itself. */
const TYPESCRIPT_FILES: DummyRuleMap = {
  "constructor-super": "off",
  "getter-return": "off",
  "no-class-assign": "off",
  "no-const-assign": "off",
  "no-dupe-class-members": "off",
  "no-dupe-keys": "off",
  "no-func-assign": "off",
  "no-import-assign": "off",
  "no-new-native-nonconstructor": "off",
  "no-obj-calls": "off",
  "no-redeclare": "off",
  "no-setter-return": "off",
  "no-this-before-super": "off",
  "no-undef": "off",
  "no-unreachable": "off",
  "no-unsafe-negation": "off",
  "no-var": "error",
  "no-with": "off",
  "prefer-const": "error",
  "prefer-rest-params": "error",
  "prefer-spread": "error",
};

/** The JS plugin recognizes imports from bun:test. Oxlint's two standalone checks
 * recognize the import and matcher patterns regardless of the runner. */
const TEST_RULES: DummyRuleMap = {
  "bun-test/expect-expect": ["error", { assertFunctionNames: ["expect", "assert.deepEqual"] }],
  "bun-test/no-commented-out-tests": "error",
  "bun-test/no-conditional-expect": "error",
  "bun-test/no-disabled-tests": "error",
  "bun-test/no-focused-tests": "error",
  "bun-test/no-identical-title": "error",
  "vitest/no-import-node-test": "error",
  "bun-test/no-interpolation-in-snapshots": "error",
  "bun-test/no-mocks-import": "error",
  "bun-test/no-standalone-expect": "error",
  "bun-test/no-unneeded-async-expect-function": "error",
  "vitest/prefer-called-exactly-once-with": "error",
  "dipper/no-concurrent-snapshots": "error",
  "bun-test/valid-describe-callback": "error",
  "bun-test/valid-expect": ["error", { maxArgs: 2 }],
  "bun-test/valid-expect-in-promise": "error",
  "bun-test/valid-title": "error",
};

/** The React Hooks plugin's recommended set. */
const REACT_HOOKS: DummyRuleMap = {
  "react/rules-of-hooks": "error",
  "react/exhaustive-deps": "warn",
  "react/static-components": "error",
  "react/use-memo": "error",
  "react/void-use-memo": "error",
  "react/preserve-manual-memoization": "error",
  "react/incompatible-library": "off",
  "react/immutability": "error",
  "react/globals": "error",
  "react/refs": "error",
  "react/set-state-in-effect": "error",
  "react/error-boundaries": "error",
  "react/purity": "error",
  "react/set-state-in-render": "error",
  "react/unsupported-syntax": "warn",
};

/** The type-aware rules, which a CommonJS file outside TypeScript can't run. */
const NOT_TYPED: DummyRuleMap = {
  "typescript/await-thenable": "off",
  "typescript/consistent-return": "off",
  "typescript/consistent-type-exports": "off",
  "typescript/dot-notation": "off",
  "typescript/no-array-delete": "off",
  "typescript/no-base-to-string": "off",
  "typescript/no-confusing-void-expression": "off",
  "typescript/no-deprecated": "off",
  "typescript/no-duplicate-type-constituents": "off",
  "typescript/no-floating-promises": "off",
  "typescript/no-for-in-array": "off",
  "typescript/no-generated-empty-object-type": "off",
  "typescript/no-implied-eval": "off",
  "typescript/no-meaningless-void-operator": "off",
  "typescript/no-misused-promises": "off",
  "typescript/no-misused-spread": "off",
  "typescript/no-mixed-enums": "off",
  "typescript/no-redundant-type-constituents": "off",
  "typescript/no-unnecessary-boolean-literal-compare": "off",
  "typescript/no-unnecessary-condition": "off",
  "typescript/no-unnecessary-qualifier": "off",
  "typescript/no-unnecessary-template-expression": "off",
  "typescript/no-unnecessary-type-arguments": "off",
  "typescript/no-unnecessary-type-assertion": "off",
  "typescript/no-unnecessary-type-conversion": "off",
  "typescript/no-unnecessary-type-parameters": "off",
  "typescript/no-unsafe-argument": "off",
  "typescript/no-unsafe-assignment": "off",
  "typescript/no-unsafe-call": "off",
  "typescript/no-unsafe-enum-assignment": "off",
  "typescript/no-unsafe-enum-comparison": "off",
  "typescript/no-unsafe-member-access": "off",
  "typescript/no-unsafe-return": "off",
  "typescript/no-unsafe-type-assertion": "off",
  "typescript/no-unsafe-unary-minus": "off",
  "typescript/no-useless-default-assignment": "off",
  "typescript/non-nullable-type-assertion-style": "off",
  "typescript/only-throw-error": "off",
  "typescript/prefer-find": "off",
  "typescript/prefer-includes": "off",
  "typescript/prefer-nullish-coalescing": "off",
  "typescript/prefer-optional-chain": "off",
  "typescript/prefer-promise-reject-errors": "off",
  "typescript/prefer-readonly": "off",
  "typescript/prefer-readonly-parameter-types": "off",
  "typescript/prefer-reduce-type-parameter": "off",
  "typescript/prefer-regexp-exec": "off",
  "typescript/prefer-return-this-type": "off",
  "typescript/prefer-string-starts-ends-with": "off",
  "typescript/promise-function-async": "off",
  "typescript/related-getter-setter-pairs": "off",
  "typescript/require-array-sort-compare": "off",
  "typescript/require-await": "off",
  "typescript/restrict-plus-operands": "off",
  "typescript/restrict-template-expressions": "off",
  "typescript/return-await": "off",
  "typescript/strict-boolean-expressions": "off",
  "typescript/strict-void-return": "off",
  "typescript/switch-exhaustiveness-check": "off",
  "typescript/unbound-method": "off",
  "typescript/use-unknown-in-catch-callback-variable": "off",
  "typescript/no-require-imports": "off",
};

export default defineConfig({
  plugins: ["typescript"],
  jsPlugins: [
    "@eslint-community/eslint-plugin-eslint-comments",
    "./scripts/lint/rules.ts",
    { name: "bun-test", specifier: "eslint-plugin-jest" },
  ],
  settings: { jest: { globalPackage: "bun:test" } },
  categories: { correctness: "off" },
  options: { typeAware: true, reportUnusedDisableDirectives: "error" },
  env: { builtin: true },
  ignorePatterns: [
    "/prototypes/",
    ".venv/",
    "**/dist/",
    // What `storybook build` writes.
    "**/storybook-static/",
    // What the tests' coverage writes, and deletes while `pnpm check` lints beside them.
    "coverage/",
    // Code copied from a registry (Bklit, shadcn, Dice UI) follows upstream, so lint skips it.
    // Type checks and formatting still cover it.
    "packages/ui/src/vendor/",
    // Acme's custom components import modules only Dipper's compiler supplies, so lint can't read
    // their types. acme-components.test.ts in server compiles and type-checks them instead.
    "fixtures/client/apps/*/components/",
  ],
  rules: {
    ...PRESETS,
    // A disabled rule needs a reason next to it.
    "@eslint-community/eslint-comments/require-description": "error",

    // Parsed at every boundary (CONCEPT.md): no casts, so outside data has to pass a schema check.
    "typescript/consistent-type-assertions": ["error", { assertionStyle: "never" }],
    "typescript/switch-exhaustiveness-check": [
      "error",
      { considerDefaultExhaustiveForUnions: false, requireDefaultForNonUnion: true },
    ],
    "typescript/strict-boolean-expressions": "error",
    "typescript/explicit-module-boundary-types": "error",
    "typescript/consistent-type-imports": "error",
    "typescript/no-import-type-side-effects": "error",
    "typescript/promise-function-async": "error",
    "typescript/require-array-sort-compare": "error",
    "typescript/prefer-readonly": "error",
    // tsconfig's noPropertyAccessFromIndexSignature asks for brackets on an index signature.
    "typescript/dot-notation": ["error", { allowIndexSignaturePropertyAccess: true }],
    "no-shadow": "error",
    "no-unused-vars": ["error", { ignoreRestSiblings: true }],

    "no-restricted-properties": ["error", NO_ENV, ...NO_STREAMS],
    "no-restricted-imports": [
      "error",
      { paths: [NO_BUN_TEST, ...NO_ENV_IMPORTS], patterns: [NO_PI] },
    ],

    // Each outside API has one module that calls it (CONCEPT.md), so its errors, retries, and
    // credentials stay in one place. Allowed files are listed at the end of this config.
    "no-restricted-globals": [
      "error",
      { name: "fetch", message: "Only the module that owns an outside API calls fetch." },
    ],

    "dipper/no-swallowed-errors": "error",
    "dipper/no-hand-built-links": "error",
    "dipper/no-git-calls": "error",
    "dipper/no-native-date-inputs": "error",
    "dipper/no-hand-built-fields": "error",
    "dipper/no-fixed-element-ids": "error",
    "dipper/no-browser-time-zone-dates": "error",
    // Unfinished work goes in an issue, not a comment. Ruff's FIX rules do the same in Python.
    "no-warning-comments": [
      "error",
      { terms: ["todo", "fixme", "xxx", "hack"], location: "anywhere" },
    ],
    // Only the CLI and the server's logger write to the terminal.
    "no-console": "error",

    // Limit complexity, nesting, and function length.
    complexity: ["error", 10],
    "max-depth": ["error", 4],
    "max-nested-callbacks": ["error", 4],
    "max-lines-per-function": ["error", { max: 60, skipBlankLines: true, skipComments: true }],

    eqeqeq: "error",
    curly: "error",
    "no-param-reassign": "error",
    "no-implicit-coercion": "error",
    "object-shorthand": "error",
    "prefer-template": "error",
  },
  overrides: [
    { files: ["**/*.ts", "**/*.tsx", "**/*.mts", "**/*.cts"], rules: TYPESCRIPT_FILES },
    {
      // Storybook prototypes are throwaway mockups that never ship, so the size limits don't apply.
      // Every other rule does. Code that moves out of prototypes/ meets the limits again.
      files: ["packages/ui/src/client/prototypes/**/*.{ts,tsx}"],
      rules: {
        complexity: "off",
        "max-depth": "off",
        "max-nested-callbacks": "off",
        "max-lines-per-function": "off",
      },
    },
    {
      files: ["**/*.test.{ts,tsx}", "**/test/**/*.{ts,tsx}"],
      rules: {
        "no-restricted-imports": ["error", { paths: NO_ENV_IMPORTS, patterns: [NO_PI] }],
      },
    },
    {
      files: ["**/*.test.{ts,tsx}"],
      plugins: ["vitest"],
      // Tests run in America/New_York (scripts/test/setup.ts), so a fixture may label local dates.
      rules: {
        ...TEST_RULES,
        "max-lines-per-function": "off",
        "max-nested-callbacks": "off",
        "dipper/no-browser-time-zone-dates": "off",
      },
    },
    {
      // Dipper does not use the React Compiler.
      files: ["packages/ui/**/*.{ts,tsx}"],
      plugins: ["react"],
      // Oxlint's purity rule reports `new Date()` during render, which ESLint's allowed and the
      // app uses to read the clock, so it stays off.
      rules: { ...REACT_HOOKS, "react/purity": "off" },
    },
    {
      // The web app's own words, where the product is always "Dipper". Elsewhere `dipper` is as
      // often the command, and a test may name a thing in code.
      files: ["packages/ui/src/**/*.{ts,tsx}"],
      rules: { "dipper/capital-dipper": "error" },
    },
    {
      files: ["packages/ui/src/**/*.test.{ts,tsx}"],
      rules: { "dipper/capital-dipper": "off" },
    },
    {
      files: ["packages/cli/src/**/*.ts", "scripts/**/*.ts"],
      rules: { "no-console": "off", "no-restricted-properties": ["error", NO_ENV] },
    },
    {
      // The server's logger, which writes each line to the container's output
      // (concept/measurement.md), and tests, which watch the streams without writing to them.
      files: ["packages/server/src/telemetry/log.ts", "**/*.test.{ts,tsx}"],
      rules: { "no-restricted-properties": ["error", NO_ENV] },
    },
    {
      // The one package that imports Pi.
      files: ["packages/agent/**/*.ts"],
      rules: { "no-restricted-imports": ["error", { paths: [NO_BUN_TEST, ...NO_ENV_IMPORTS] }] },
    },
    {
      files: ["packages/agent/**/*.test.ts", "packages/agent/**/test/**/*.ts"],
      rules: { "no-restricted-imports": ["error", { paths: NO_ENV_IMPORTS }] },
    },
    {
      // The modules that run git, the module that builds addresses, and tests, which set up repos.
      files: [
        "scripts/checks/files.ts",
        "scripts/acme-repo.ts",
        "packages/core/src/repo/git.ts",
        "packages/core/src/web/view.ts",
        "**/*.test.{ts,tsx}",
      ],
      rules: { "dipper/no-hand-built-links": "off", "dipper/no-git-calls": "off" },
    },
    {
      // The one text box, which every other file uses.
      files: ["packages/ui/src/client/components/text-area.tsx"],
      rules: { "dipper/no-hand-built-fields": "off" },
    },
    {
      // The config module, the only reader of environment variables.
      files: ["packages/core/src/config.ts"],
      rules: { "no-restricted-properties": "off" },
    },
    {
      // Cube's API, Dagster's API for load.*, GitHub's API for feedback.file's issues, Dipper's own
      // API as the browser calls it, Postmark's email API, TypeSafe's decision API for the chat's
      // auto-allow, and the test that proves the offline guard blocks fetch.
      files: [
        "packages/core/src/cube/client.ts",
        "packages/core/src/dagster/client.ts",
        "packages/core/src/email.ts",
        "packages/core/src/github/issues.ts",
        "packages/core/src/typesafe/client.ts",
        "packages/ui/src/client/api.ts",
        "scripts/test/setup.test.ts",
      ],
      rules: { "no-restricted-globals": "off" },
    },
    {
      // Cube loads its config file with require(), so it stays CommonJS and outside TypeScript.
      // So does Dipper's part of it, which a client's cube.js loads the same way. It runs in Cube,
      // whose settings are environment variables, out of reach of Dipper's config module.
      files: ["fixtures/client/cube.js", "stack/cube/*.js"],
      globals: { module: "writable", process: "readonly", require: "readonly" },
      rules: {
        ...NOT_TYPED,
        "typescript/no-require-imports": "off",
        "no-restricted-properties": "off",
      },
    },
  ],
});
