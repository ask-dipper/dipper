import { afterAll, expect, it } from "bun:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { extractReleaseNotes, parseGithubReleases } from "../github/releases.ts";
import { runCommand } from "../registry.ts";
import { contextIn, fixtureRepo } from "../test/client-repo.ts";
import { version as currentDipper } from "../version.ts";

const tempDirs: string[] = [];
afterAll(async () => {
  await Promise.all(tempDirs.map(async (dir) => rm(dir, { recursive: true, force: true })));
});

it("extracts release notes after ## Changes and groups Dipper vs Connectors tags", () => {
  const body = [
    "**Upgrade: needs steps.** Do these first:",
    "",
    "- Breaking: changed thing. Upgrade step: do X.",
    "",
    "## Changes",
    "",
    "- Breaking: changed thing. Upgrade step: do X.",
    "- Added feature. Upgrade step: none.",
  ].join("\n");
  expect(extractReleaseNotes(body)).toBe(
    "- Breaking: changed thing. Upgrade step: do X.\n- Added feature. Upgrade step: none.",
  );

  const parsed = parseGithubReleases(
    [
      { tag_name: "v99.1.0", body },
      { tag_name: "connectors-v99.0.0", body: "## Changes\n\n- Added source. Upgrade step: none." },
      { tag_name: "nightly", body: "## Changes\n\n- Pending change. Upgrade step: none." },
      { tag_name: "v99.2.0", body: "- Draft only.", draft: true },
    ],
    "2026-12-28T15:00:00.000Z",
  );
  expect(parsed.dipper.releases.map((r) => r.version)).toEqual(["99.1.0"]);
  expect(parsed.dipper.releases[0]?.breaking).toBe(true);
  expect(parsed.dipper.unreleased).toBe("- Pending change. Upgrade step: none.");
  expect(parsed.connectors.releases.map((r) => r.version)).toEqual(["99.0.0"]);
});

it("uses GitHub releases when available and passes refresh through", async () => {
  const repoDir = await fixtureRepo();
  tempDirs.push(repoDir);
  await writeFile(join(repoDir, "dipper.env"), `DIPPER_VERSION=${currentDipper}\n`);
  await writeFile(join(repoDir, "toolkit.env"), "TOOLKIT_VERSION=10.0.0\n");

  const calls: boolean[] = [];
  const fetched = parseGithubReleases(
    [
      {
        tag_name: "v99.0.0",
        body: "## Changes\n\n- Breaking: big change. Upgrade step: run migration.",
      },
      {
        tag_name: "connectors-v11.0.0",
        body: "## Changes\n\n- New connector. Upgrade step: none.",
      },
    ],
    "2026-12-28T15:00:00.000Z",
  );
  const context = {
    ...contextIn(repoDir, "maya@acme.com", { apiUrl: "", secret: "" }),
    fetchReleases: async (refresh: boolean) => {
      calls.push(refresh);
      return Promise.resolve(fetched);
    },
  };

  const reply = await runCommand("stack.get", { refresh: true }, context);
  expect(calls).toEqual([true]);
  expect(reply).toMatchObject({
    ok: true,
    result: {
      source: "github",
      checkedAt: "2026-12-28T15:00:00.000Z",
      dipper: {
        running: currentDipper,
        pinned: currentDipper,
        latest: "99.0.0",
        newer: [{ version: "99.0.0", breaking: true, needsSteps: true }],
      },
      connectors: {
        pinned: "10.0.0",
        latest: "11.0.0",
        newer: [{ version: "11.0.0", breaking: false, needsSteps: false }],
      },
    },
  });
});

it("falls back to local CHANGELOG.md files when GitHub is unavailable", async () => {
  const repoDir = await fixtureRepo();
  const notesDir = await mkdtemp(join(tmpdir(), "dipper-stack-notes-"));
  tempDirs.push(repoDir, notesDir);
  await writeFile(join(repoDir, "toolkit.env"), "TOOLKIT_VERSION=2.0.0\n");
  const toolkitNotes = join(notesDir, "CONNECTORS.md");
  await writeFile(
    toolkitNotes,
    "# Changelog\n\n## 2.1.0\n\n- Added sync. Upgrade step: none.\n\n## 2.0.0\n\n- Initial. Upgrade step: none.\n",
  );
  const context = {
    ...contextIn(repoDir, "maya@acme.com", { apiUrl: "", secret: "" }),
    toolkitNotes,
    fetchReleases: async () => Promise.resolve(undefined),
  };

  const reply = await runCommand("stack.get", {}, context);
  expect(reply).toMatchObject({
    ok: true,
    result: {
      source: "local",
      dipper: { running: currentDipper },
      connectors: {
        pinned: "2.0.0",
        latest: "2.1.0",
        newer: [{ version: "2.1.0", breaking: false, needsSteps: false }],
      },
    },
  });
});
