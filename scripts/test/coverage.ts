// Each isolated test file gets its own counters. Load the code prepared once by checks/coverage.ts
// at its original path so imports, module mocks and import.meta.dirname still work.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { relative, resolve } from "node:path";
import { afterAll } from "bun:test";
import type { FileCoverageData } from "istanbul-lib-coverage";

const root = process.cwd();
Bun.plugin({
  name: "coverage",
  setup(build) {
    build.onLoad({ filter: /\/(?:packages\/[^/]+\/src|scripts)\/.+\.tsx?$/ }, ({ path }) => {
      const cached = resolve(root, "coverage/instrumented", relative(root, path));
      return {
        contents: readFileSync(existsSync(cached) ? cached : path, "utf8"),
        loader: path.endsWith(".tsx") ? "tsx" : "ts",
      };
    });
  },
});

declare const __coverage__: Record<string, FileCoverageData> | undefined;

afterAll(() => {
  const hits = Object.entries(typeof __coverage__ === "undefined" ? {} : __coverage__).map(
    ([file, { s, f, b }]) => [file, { s, f, b }],
  );
  const name = relative(root, Bun.main).replaceAll("/", "-");
  writeFileSync(
    resolve(root, "coverage/hits", `${name}.json`),
    JSON.stringify(Object.fromEntries(hits)),
  );
});
