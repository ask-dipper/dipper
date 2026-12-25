import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { expect, it } from "bun:test";

// Node 24 aborts the whole process, not only the worker, when a worker ends while it loads a module
// that imports one with a top-level await (https://github.com/nodejs/node/issues/67550). A read
// worker may end at any time, so nothing it imports may have one. require() refuses such a module,
// however deep it is.
it("loads nothing that awaits at its top level, so ending it early can't stop the server", () => {
  const entry = new URL("./read-worker.ts", import.meta.url);
  const imported = [...readFileSync(entry, "utf8").matchAll(/ from "([^"]+)";/g)].map(
    ([, name]) => name,
  );
  expect(imported).toContain("@dipper/core");
  const script = `
    const load = require("node:module").createRequire(${JSON.stringify(entry.href)});
    ${JSON.stringify(imported)}.forEach((name) => load(name));
    console.log("loaded");`;
  const { stdout, stderr } = spawnSync(
    "node",
    ["--experimental-print-required-tla", "--input-type=commonjs", "--eval", script],
    { encoding: "utf8", timeout: 30_000 },
  );
  expect({ stdout, stderr }).toEqual({ stdout: "loaded\n", stderr: "" });
}, 40_000);
