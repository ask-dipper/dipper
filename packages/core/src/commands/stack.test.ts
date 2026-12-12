// stack.get over made-up client repos and a made-up Pipelines changelog: Dipper's running release
// and, when configured, the Pipelines toolkit version and release notes.
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeAll, describe, expect, it } from "bun:test";
import type { Context } from "../command.ts";
import { runCommand } from "../registry.ts";
import { fakeCube } from "../test/fake-cube.ts";
import { version as dipperVersion } from "../version.ts";
import { clientRepo, clientRepoWith } from "./client-repo.ts";

const cube = fakeCube();

const CHANGELOG = `# Changelog

## Unreleased

- A change no release has yet. Upgrade step: none.

## 2.10.0

- Breaking: \`orders_load\` is now \`shop_orders_load\`. Upgrade step: rename it in saved runs.

## 2.2.0

- Returns load four days per run. Upgrade step: none.

## 2.1.1

- A fix. Upgrade step: none.
`;

describe("stack.get", () => {
  let repoDir: string;
  let notes: string;
  const as = (email: string, toolkitNotes?: string): Context => ({
    ...cube.as(email, repoDir),
    toolkitNotes,
  });

  beforeAll(async () => {
    repoDir = await clientRepoWith("toolkit.env", "TOOLKIT_VERSION=2.1.1\n", false);
    notes = join(await mkdtemp(join(tmpdir(), "dipper-stack-")), "CHANGELOG.md");
    await writeFile(notes, CHANGELOG);
  });

  it("returns Dipper's release and Pipelines version with newer releases", async () => {
    expect(await runCommand("stack.get", {}, as("omar@acme.com", notes))).toEqual({
      ok: true,
      result: {
        dipper: dipperVersion,
        pipelines: {
          pinned: "2.1.1",
          latest: "2.10.0",
          newer: [
            {
              version: "2.2.0",
              breaking: false,
              notes: "- Returns load four days per run. Upgrade step: none.",
            },
            {
              version: "2.10.0",
              breaking: true,
              notes:
                "- Breaking: `orders_load` is now `shop_orders_load`. Upgrade step: rename it in saved runs.",
            },
          ],
        },
      },
    });
  });

  it("omits pipelines when the workspace pins no toolkit version", async () => {
    const bare = await clientRepo(false);
    expect(await runCommand("stack.get", {}, cube.as("omar@acme.com", bare))).toEqual({
      ok: true,
      result: { dipper: dipperVersion },
    });
  });

  it("returns just the pinned version when release notes are absent, missing, or stale", async () => {
    expect(await runCommand("stack.get", {}, as("omar@acme.com"))).toEqual({
      ok: true,
      result: { dipper: dipperVersion, pipelines: { pinned: "2.1.1" } },
    });
    expect(await runCommand("stack.get", {}, as("omar@acme.com", `${notes}.gone`))).toEqual({
      ok: true,
      result: { dipper: dipperVersion, pipelines: { pinned: "2.1.1" } },
    });
    const stale = join(await mkdtemp(join(tmpdir(), "dipper-stack-")), "CHANGELOG.md");
    await writeFile(stale, "## 2.0.0\n\n- Older notes.\n");
    expect(await runCommand("stack.get", {}, as("omar@acme.com", stale))).toEqual({
      ok: true,
      result: { dipper: dipperVersion, pipelines: { pinned: "2.1.1" } },
    });
  });

  it("returns unreleased notes for a nightly pin", async () => {
    const nightly = await clientRepoWith("toolkit.env", "TOOLKIT_VERSION=nightly\n", false);
    expect(
      await runCommand(
        "stack.get",
        {},
        { ...cube.as("omar@acme.com", nightly), toolkitNotes: notes },
      ),
    ).toEqual({
      ok: true,
      result: {
        dipper: dipperVersion,
        pipelines: {
          pinned: "nightly",
          latest: "2.10.0",
          newer: [],
          unreleased: "- A change no release has yet. Upgrade step: none.",
        },
      },
    });
  });

  it("allows admins, developers, and support, and refuses viewers and editors", async () => {
    expect(await runCommand("stack.get", {}, as("maya@acme.com"))).toMatchObject({ ok: true });
    expect(await runCommand("stack.get", {}, as("omar@acme.com"))).toMatchObject({ ok: true });
    const base = as("sam@acme.com");
    const supportOnly: Context = {
      ...base,
      person: { ...base.person, role: "viewer", admin: false, support: true },
    };
    expect(await runCommand("stack.get", {}, supportOnly)).toMatchObject({ ok: true });
    const editorOnly: Context = {
      ...base,
      person: { ...base.person, role: "editor", admin: false, support: false },
    };
    expect(await runCommand("stack.get", {}, as("sam@acme.com"))).toMatchObject({
      ok: false,
      error: { code: "forbidden" },
    });
    expect(await runCommand("stack.get", {}, editorOnly)).toMatchObject({
      ok: false,
      error: { code: "forbidden" },
    });
  });
});
