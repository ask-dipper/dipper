// The loader the stack scripts source, on made-up values in a temporary folder.
import { execFileSync } from "node:child_process";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "bun:test";

describe("the loader the stack scripts source", () => {
  const LOADER = resolve(import.meta.dirname, "../stack/env.sh");

  it("exports the file's settings, and leaves set ones and empty ones alone", async () => {
    const folder = await mkdtemp(join(tmpdir(), "dipper-env-"));
    const file = join(folder, ".env");
    await writeFile(
      file,
      [
        "# A comment",
        "PLAIN=made-up",
        "QUOTED='Dipper <sign-in@example.com>'",
        "SET_ALREADY=from-file",
        "EMPTY=",
        "RUN=$(touch should-not-exist)",
      ].join("\n"),
    );
    const script = `source "${LOADER}"; printf '%s|' "$PLAIN" "$QUOTED" "$SET_ALREADY" "\${EMPTY-unset}" "$RUN"`;
    const out = execFileSync("bash", ["-c", script], {
      cwd: folder,
      encoding: "utf8",
      env: { PATH: "/usr/bin:/bin", DIPPER_ENV_FILE: file, SET_ALREADY: "from-shell" },
    });
    expect(out).toBe(
      "made-up|Dipper <sign-in@example.com>|from-shell|unset|$(touch should-not-exist)|",
    );
  });
});
