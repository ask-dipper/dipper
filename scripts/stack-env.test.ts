// The loader the stack scripts source, on made-up values in a temporary folder.
import { execFileSync, spawnSync } from "node:child_process";
import { chmod, link, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "bun:test";

describe("the loader the stack scripts source", () => {
  const LOADER = resolve(import.meta.dirname, "../stack/env.sh");

  it("loads only private settings files and keeps failures secret", async () => {
    const folder = await mkdtemp(join(tmpdir(), "dipper-env-access-"));
    const file = join(folder, ".env");
    const other = join(folder, "other");
    function expectRefusal(): void {
      const result = spawnSync("bash", ["-ec", 'source "$1"; test -n "$SETTING"', "bash", LOADER], {
        cwd: folder,
        encoding: "utf8",
        env: { PATH: "/usr/bin:/bin", DIPPER_ENV_FILE: file },
      });
      expect(result.stdout).toBe("");
      expect(result.stderr).not.toContain("made-up-value");
      expect(result.stderr).toContain("0600");
      expect(result.status).toBe(1);
    }
    try {
      await writeFile(file, "SETTING=made-up-value\n");
      for (const mode of [0o644, 0o640, 0o620, 0o601]) {
        await chmod(file, mode);
        expectRefusal();
      }
      await chmod(file, 0o600);
      await link(file, other);
      expectRefusal();
      await rm(file);
      await symlink(other, file);
      expectRefusal();
    } finally {
      await rm(folder, { recursive: true });
    }
  });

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
      { mode: 0o400 },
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
