// scripts/feedback-setup.sh, checked by test-feedback-setup.sh with a made-up SSH and systemd.
import { spawnSync } from "node:child_process";
import { resolve } from "node:path";
import { expect, test } from "bun:test";

test("feedback setup keeps the token private and installs only what a person approves", () => {
  const { status, stderr } = spawnSync("bash", ["scripts/test-feedback-setup.sh"], {
    cwd: resolve(import.meta.dirname, ".."),
    env: { PATH: "/usr/bin:/bin" },
    encoding: "utf8",
    timeout: 20_000,
  });
  expect({ status, stderr }).toEqual({ status: 0, stderr: "" });
});
