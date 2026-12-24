import { describe, expect, it } from "bun:test";
import {
  chmod,
  lstat,
  mkdir,
  readdir,
  readFile,
  rename,
  stat,
  symlink,
  unlink,
  writeFile,
} from "node:fs/promises";
import { join } from "node:path";
import { findPerson } from "../access/access.ts";
import { ACCESS, clientRepo } from "../commands/client-repo.ts";
import { failure } from "../test/command-error.ts";
import { applyRepoChanges, type FileChange } from "./change.ts";
import { git } from "./git.ts";

const MAYA = findPerson(ACCESS, "maya@acme.com");
const APP = "apps/sales/app.yaml";

async function repo() {
  const repoDir = await clientRepo(true);
  return {
    repoDir,
    status: async () => git(repoDir, ["status", "--porcelain", "--untracked-files=all"]),
    text: async (file: string) => readFile(join(repoDir, file), "utf8"),
    apply: async (changes: readonly FileChange[]) =>
      applyRepoChanges({ repoDir, person: MAYA }, changes, "Change it", true, false),
  };
}

describe("a removal git refuses to commit", () => {
  it.each([
    ["alone", []],
    ["with a new file", [{ file: "hubs/new.yaml", before: undefined, text: "id: new\n" }]],
  ])("leaves nothing staged, %s", async (_, others) => {
    const { repoDir, status, text, apply } = await repo();
    const hook = join(repoDir, ".git", "hooks", "pre-commit");
    await writeFile(hook, "#!/bin/sh\nexit 1\n");
    await chmod(hook, 0o755);
    const before = await text(APP);
    const changes = [{ file: APP, before, text: undefined }, ...others];

    expect((await failure(apply(changes))).message).toContain("so Dipper undid it");
    expect(await text(APP)).toBe(before);
    expect(await status()).toBe("");

    await unlink(hook);
    await apply(changes);
    expect(await status()).toBe("");
    expect(await git(repoDir, ["ls-files", APP])).toBe("");
  });
});

describe("removing a file that was never committed", () => {
  const FILE = "hubs/draft.yaml";
  const removal = [{ file: FILE, before: "id: draft\n", text: undefined }];

  it.each([
    ["untracked", false],
    ["only staged", true],
  ])("is refused, and leaves the file and the index alone: %s", async (_, staged) => {
    const { repoDir, status, text, apply } = await repo();
    await mkdir(join(repoDir, "hubs"));
    await writeFile(join(repoDir, FILE), "id: draft\n");
    if (staged) {
      await git(repoDir, ["add", FILE]);
    }
    const was = await status();

    const { message } = await failure(apply(removal));
    expect(message).toStartWith(`${FILE} has never been committed to git`);
    expect(await text(FILE)).toBe("id: draft\n");
    expect(await status()).toBe(was);
  });

  it("is refused in a repo with no commits yet", async () => {
    const repoDir = await clientRepo(false);
    await git(repoDir, ["init", "--quiet"]);
    const change = { file: APP, before: "", text: undefined };
    const applied = applyRepoChanges({ repoDir, person: MAYA }, [change], "Remove", true, false);
    expect((await failure(applied)).message).toContain("has never been committed to git");
  });
});

describe("writing a file", () => {
  const change = (before: string, text: string) => [{ file: "access.yaml", before, text }];
  const plain = async (repoDir: string, changes: readonly FileChange[]) =>
    applyRepoChanges({ repoDir, person: MAYA }, changes, "Change it", false, false);

  it("never shows a reader an empty file", async () => {
    const repoDir = await clientRepo(false);
    const path = join(repoDir, "access.yaml");
    const other = `${ACCESS}# changed\n`;
    let writing = true;
    const seen = new Set<string>();
    async function read() {
      while (writing) {
        seen.add(await readFile(path, "utf8"));
      }
    }
    const reading = read();
    for (let turn = 0; turn < 150; turn += 1) {
      await plain(repoDir, change(ACCESS, other));
      await plain(repoDir, change(other, ACCESS));
    }
    writing = false;
    await reading;
    expect([...seen].filter((text) => text !== ACCESS && text !== other)).toEqual([]);
  });

  it("keeps the file's mode, and writes through a link", async () => {
    const repoDir = await clientRepo(false);
    const real = join(repoDir, "shared.yaml");
    await rename(join(repoDir, "access.yaml"), real);
    await chmod(real, 0o640);
    await symlink("shared.yaml", join(repoDir, "access.yaml"));
    await plain(repoDir, change(ACCESS, "people: []\n"));
    expect(await readFile(real, "utf8")).toBe("people: []\n");
    expect((await stat(real)).mode & 0o777).toBe(0o640);
    expect((await lstat(join(repoDir, "access.yaml"))).isSymbolicLink()).toBe(true);
  });

  // Dagster's containers mount client.yaml as a single file, which follows the inode.
  it("keeps client.yaml the same file through a write, a shorter one, and an undo", async () => {
    const { repoDir, text, apply } = await repo();
    const path = join(repoDir, "client.yaml");
    const before = "client: acme\ntimezone: America/New_York\n";
    const shorter = "client: acmé\n";
    await apply([{ file: "client.yaml", before: undefined, text: before }]);
    const { ino } = await stat(path);

    await apply([{ file: "client.yaml", before, text: shorter }]);
    expect(await text("client.yaml")).toBe(shorter);
    await apply([{ file: "client.yaml", before: shorter, text: before }]);
    expect(await text("client.yaml")).toBe(before);

    const blocked = { file: "apps/sales", before: undefined, text: "a folder is here" };
    const both = [{ file: "client.yaml", before, text: shorter }, blocked];
    const error: unknown = await plain(repoDir, both).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(Error);
    expect(await text("client.yaml")).toBe(before);

    const hook = join(repoDir, ".git", "hooks", "pre-commit");
    await writeFile(hook, "#!/bin/sh\nexit 1\n");
    await chmod(hook, 0o755);
    await failure(apply([{ file: "client.yaml", before, text: shorter }]));
    expect(await text("client.yaml")).toBe(before);
    expect((await stat(path)).ino).toBe(ino);
  });

  it("undoes the files before one it can't write, and leaves nothing behind", async () => {
    const repoDir = await clientRepo(false);
    const names = (await readdir(repoDir, { recursive: true })).toSorted();
    const blocked = { file: "apps/sales", before: undefined, text: "a folder is here" };
    const error: unknown = await plain(repoDir, [...change(ACCESS, "people: []\n"), blocked]).then(
      () => undefined,
      (caught: unknown) => caught,
    );
    expect(error).toBeInstanceOf(Error);
    expect(await readFile(join(repoDir, "access.yaml"), "utf8")).toBe(ACCESS);
    expect((await readdir(repoDir, { recursive: true })).toSorted()).toEqual(names);
  });
});
