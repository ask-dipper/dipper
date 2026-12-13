// Settings changes that arrive at the same time, as from two people in the web app, or the web
// app and the CLI. Each one reads the file the one before it left, and commits on its own.
import { chmod, mkdir, readdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "bun:test";
import { eventually } from "../../../../scripts/test/eventually.ts";
import { git } from "../repo/git.ts";
import { withWriteLock } from "../repo/lock.ts";
import { runCommand } from "../registry.ts";
import { clientRepo, failed, fileIn, LOCKED, logOf, SALES } from "./client-repo.ts";
import { salesCube } from "../test/drafts-repo.ts";

const fake = salesCube();

const contextAs = fake.as;

const RENAMED_AND_LOCKED = SALES.replace("title: Weekly sales", "title: Sales by week").replace(
  "owner: li@acme.com\n",
  "owner: li@acme.com\nlocked: true\n",
);

/** Renames the sales app as omar while li locks it. */
async function renameWhileLocking(repoDir: string) {
  return Promise.all([
    runCommand(
      "app.set",
      { app: "sales", title: "Sales by week" },
      contextAs("omar@acme.com", repoDir),
    ),
    runCommand("app.set", { app: "sales", locked: true }, contextAs("li@acme.com", repoDir)),
  ]);
}

/**
 * What each commit changed, by its author and message. The order of changes that arrive at once
 * is whichever reaches the file first, so this doesn't depend on it. Setup commits show nothing.
 */
async function changesIn(repoDir: string): Promise<Record<string, string>> {
  const hashes = (await git(repoDir, ["rev-list", "HEAD"])).trim().split("\n");
  const entries = await Promise.all(
    hashes.map(async (hash) => {
      const subject = (await git(repoDir, ["show", "--no-patch", "--format=%ae: %s", hash])).trim();
      const changed = subject.startsWith("setup@")
        ? ""
        : (await git(repoDir, ["diff", "--numstat", `${hash}~1`, hash])).trim();
      return [subject, changed] as const;
    }),
  );
  return Object.fromEntries(entries);
}

/** Nothing Dipper's lock leaves behind, and nothing left to commit. */
async function expectClean(repoDir: string): Promise<void> {
  expect(await git(repoDir, ["status", "--porcelain", "--ignored"])).toBe("");
  expect(await readdir(join(repoDir, ".git"))).not.toContainEqual(
    expect.stringContaining("dipper-write"),
  );
}

describe("changes to apps at the same time", () => {
  it("lands both changes to one app, each committed as its person", async () => {
    const repoDir = await clientRepo(true);
    const [renamed, locked] = await renameWhileLocking(repoDir);
    expect(renamed).toMatchObject({ ok: true });
    expect(locked).toMatchObject({ ok: true });
    expect(await fileIn(repoDir)).toBe(RENAMED_AND_LOCKED);
    expect(await changesIn(repoDir)).toEqual({
      // The rename arrived first, so the lock's message names the title it left.
      'li@acme.com: Lock app "Sales by week"': "1\t0\tapps/sales/app.yaml",
      'omar@acme.com: Rename app "Weekly sales" to "Sales by week"': "1\t1\tapps/sales/app.yaml",
      "setup@acme.com: Start": "",
    });
    await expectClean(repoDir);
  });

  it("commits changes to two apps in one repo, which share git's index", async () => {
    const repoDir = await clientRepo(true);
    await mkdir(join(repoDir, "apps", "costs"), { recursive: true });
    const costs = SALES.replace("id: sales", "id: costs").replace("Weekly sales", "Costs");
    await writeFile(join(repoDir, "apps", "costs", "app.yaml"), costs);
    await git(repoDir, ["add", "."]);
    await git(repoDir, [
      "-c",
      "user.name=Setup",
      "-c",
      "user.email=setup@acme.com",
      "commit",
      "-qm",
      "Costs",
    ]);
    const changes = await Promise.all(
      ["sales", "costs"].map(async (app) =>
        runCommand("app.set", { app, locked: true }, contextAs("li@acme.com", repoDir)),
      ),
    );
    expect(changes).toMatchObject([{ ok: true }, { ok: true }]);
    expect(await changesIn(repoDir)).toEqual({
      'li@acme.com: Lock app "Costs"': "1\t0\tapps/costs/app.yaml",
      'li@acme.com: Lock app "Weekly sales"': "1\t0\tapps/sales/app.yaml",
      "setup@acme.com: Costs": "",
      "setup@acme.com: Start": "",
    });
    await expectClean(repoDir);
  });

  it("puts back only its own change when git refuses one commit", async () => {
    const repoDir = await clientRepo(true);
    const hook = join(repoDir, ".git", "hooks", "commit-msg");
    await writeFile(hook, '#!/bin/sh\nif grep -q "^Lock" "$1"; then exit 1; fi\n');
    await chmod(hook, 0o755);
    const [renamed, locked] = await renameWhileLocking(repoDir);
    expect(renamed).toMatchObject({ ok: true });
    expect(locked).toEqual(
      failed(
        "upstream",
        "Git couldn't commit the change to apps/sales/app.yaml, so Dipper undid it.",
      ),
    );
    expect(await fileIn(repoDir)).toBe(
      SALES.replace("title: Weekly sales", "title: Sales by week"),
    );
    expect(await logOf(repoDir)).toEqual([
      'omar@acme.com: Rename app "Weekly sales" to "Sales by week"',
      "setup@acme.com: Start",
    ]);
    await expectClean(repoDir);
  });
});

describe("who may change an app, decided on the file as it is when the change runs", () => {
  it("refuses a sharing review if the app changed while Cube was checking it", async () => {
    const repoDir = await clientRepo(false);
    const changed = SALES.replace("title: Weekly sales", "title: Monthly sales");
    fake.members.set("everyone", [
      { name: "orders.count", kind: "measure" },
      { name: "orders.cogs", kind: "measure" },
    ]);
    const pending = await withWriteLock(repoDir, async () => {
      const sharing = runCommand(
        "app.set",
        { app: "sales", visibility: "workspace" },
        contextAs("li@acme.com", repoDir),
      );
      await eventually(() => {
        expect(fake.metaReads.length).toBeGreaterThan(0);
      });
      await writeFile(join(repoDir, "apps", "sales", "app.yaml"), changed);
      return { sharing };
    });
    expect(await pending.sharing).toEqual(
      failed("conflict", "App sales changed while its settings were being checked. Try again."),
    );
    expect(await fileIn(repoDir)).toBe(changed);
  });

  it("refuses an editor's rename that arrives just after the owner's lock", async () => {
    const repoDir = await clientRepo(true);
    const [locked, renamed] = await Promise.all([
      runCommand("app.set", { app: "sales", locked: true }, contextAs("li@acme.com", repoDir)),
      runCommand(
        "app.set",
        { app: "sales", title: "Sales by week" },
        contextAs("omar@acme.com", repoDir),
      ),
    ]);
    expect(locked).toMatchObject({ ok: true });
    expect(renamed).toEqual(LOCKED);
    expect(await fileIn(repoDir)).toContain("title: Weekly sales");
  });
});
