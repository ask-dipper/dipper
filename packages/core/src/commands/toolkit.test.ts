// toolkit.get over made-up client repos and a made-up Pipelines changelog: the version a client
// pins, and the release notes of each newer one.
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeAll, describe, expect, it } from "bun:test";
import type { Context } from "../command.ts";
import { runCommand } from "../registry.ts";
import { fakeCube } from "../test/fake-cube.ts";
import { clientRepo, clientRepoWith } from "./client-repo.ts";

const cube = fakeCube();

const CHANGELOG = `# Changelog

Each toolkit version is one set of images.

## Unreleased

- A change no release has yet. Upgrade step: none.

## 2.10.0

- Breaking: \`orders_load\` is now \`shop_orders_load\`. Upgrade step: rename
  it in saved runs.

## 2.2.0

- Returns load four days per run. Upgrade step: none.

## 2.1.1

- A fix. Upgrade step: none.

## 2.1.0

- Older notes.
`;

describe("toolkit.get", () => {
  let repoDir: string;
  let notes: string;
  const as = (email: string, toolkitNotes?: string): Context => ({
    ...cube.as(email, repoDir),
    toolkitNotes,
  });

  beforeAll(async () => {
    repoDir = await clientRepoWith("toolkit.env", "# The one pin.\nTOOLKIT_VERSION=2.1.1\n", false);
    notes = join(await mkdtemp(join(tmpdir(), "dipper-toolkit-")), "CHANGELOG.md");
    await writeFile(notes, CHANGELOG);
  });

  it("gives the pinned version and each newer release's notes, oldest first", async () => {
    expect(await runCommand("toolkit.get", {}, as("omar@acme.com", notes))).toEqual({
      ok: true,
      result: {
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
              "- Breaking: `orders_load` is now `shop_orders_load`. Upgrade step: rename\n  it in saved runs.",
          },
        ],
      },
    });
  });

  it("gives only the pinned version where the stack has no release notes", async () => {
    expect(await runCommand("toolkit.get", {}, as("omar@acme.com"))).toEqual({
      ok: true,
      result: { pinned: "2.1.1" },
    });
  });

  it("says so when the release notes file is missing", async () => {
    const result = await runCommand("toolkit.get", {}, as("omar@acme.com", `${notes}.gone`));
    expect(result).toMatchObject({ ok: false, error: { code: "not_set_up" } });
  });

  it("says so when the release notes don't reach the pinned version", async () => {
    const old = join(await mkdtemp(join(tmpdir(), "dipper-toolkit-")), "CHANGELOG.md");
    await writeFile(old, "## 2.1.0\r\n\r\n- Older notes.\r\n");
    const result = await runCommand("toolkit.get", {}, as("omar@acme.com", old));
    expect(result).toMatchObject({
      ok: false,
      error: { code: "not_set_up" },
    });
  });

  it("reads a changelog with Windows line endings", async () => {
    const windows = join(await mkdtemp(join(tmpdir(), "dipper-toolkit-")), "CHANGELOG.md");
    await writeFile(windows, CHANGELOG.replaceAll("\n", "\r\n"));
    const result = await runCommand("toolkit.get", {}, as("omar@acme.com", windows));
    expect(result).toMatchObject({ ok: true, result: { pinned: "2.1.1", latest: "2.10.0" } });
  });

  it("gives a nightly pin the newest release and the changes it has beyond it", async () => {
    const nightly = await clientRepoWith("toolkit.env", "TOOLKIT_VERSION=nightly\n", false);
    const result = await runCommand(
      "toolkit.get",
      {},
      {
        ...cube.as("omar@acme.com", nightly),
        toolkitNotes: notes,
      },
    );
    expect(result).toEqual({
      ok: true,
      result: {
        pinned: "nightly",
        latest: "2.10.0",
        newer: [],
        unreleased: "- A change no release has yet. Upgrade step: none.",
      },
    });
  });

  it("says so when the client repo pins no version", async () => {
    const bare = await clientRepo(false);
    const result = await runCommand("toolkit.get", {}, { ...cube.as("omar@acme.com", bare) });
    expect(result).toMatchObject({ ok: false, error: { code: "not_set_up" } });
  });

  it("refuses someone who isn't a developer", async () => {
    const result = await runCommand("toolkit.get", {}, as("sam@acme.com", notes));
    expect(result).toMatchObject({ ok: false, error: { code: "forbidden" } });
  });
});
