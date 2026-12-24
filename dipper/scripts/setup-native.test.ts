import { spawnSync } from "node:child_process";
import { expect, test } from "bun:test";
import { ROOT } from "./checks/files.ts";
import { NODE } from "./test/node.ts";

test("it ends once it has said its line, even while a connection it gave up on stays open", () => {
  // A system nobody builds for, so that this never reaches GitHub, and a timer as the connection.
  const before = `Object.defineProperty(process, "arch", { value: "none" }); setInterval(() => {}, 1000);`;
  const { status, stdout } = spawnSync(
    NODE,
    ["--import", `data:text/javascript,${encodeURIComponent(before)}`].concat(
      "scripts/setup-native.ts",
      "--prebuilt",
    ),
    { cwd: ROOT, encoding: "utf8", timeout: 10_000 },
  );
  expect(stdout).toBe(
    "Using the TypeScript readers. There is no prebuilt library for this system.\n",
  );
  expect(status).toBe(0);
});
