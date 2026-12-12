import { chmod, mkdtemp, readdir, stat, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "bun:test";
import { rejectionOf } from "../../../../scripts/test/rejection.ts";
import { folderFiles } from "./attached-files.ts";

const FILE = {
  conversation: "c-1",
  person: "Omar@Acme.com",
  name: "targets.csv",
  text: "region,target\nnorth,100\n",
};

const store = async () => folderFiles(join(await mkdtemp(join(tmpdir(), "dipper-files-")), "f"));

describe("attached files", () => {
  it("reads a file back for the person, in the conversation it was attached to", async () => {
    const files = await store();
    const id = await files.keep(FILE);
    expect(id).toMatch(/^[0-9a-f-]{36}$/);
    expect(await files.read(id, { conversation: "c-1", person: "omar@acme.com" })).toEqual({
      ...FILE,
      person: "omar@acme.com",
    });
  });

  it("reads nothing for another person, another conversation, or an ID it never gave", async () => {
    const files = await store();
    const id = await files.keep(FILE);
    expect(await files.read(id, { conversation: "c-1", person: "sam@acme.com" })).toBeUndefined();
    expect(await files.read(id, { conversation: "c-2", person: FILE.person })).toBeUndefined();
    const other = "00000000-0000-4000-8000-000000000000";
    expect(await files.read(other, { conversation: "c-1", person: FILE.person })).toBeUndefined();
    expect(await files.read("../x", { conversation: "c-1", person: FILE.person })).toBeUndefined();
  });

  it("keeps the folder and attachments private and tightens older copies on read", async () => {
    const dir = join(await mkdtemp(join(tmpdir(), "dipper-files-")), "f");
    const files = folderFiles(dir);
    const id = await files.keep(FILE);
    const file = join(dir, `${id}.json`);
    expect((await stat(dir)).mode & 0o777).toBe(0o700);
    expect((await stat(file)).mode & 0o777).toBe(0o600);
    await chmod(dir, 0o755);
    await chmod(file, 0o644);
    expect(await files.read(id, FILE)).toMatchObject({ text: FILE.text });
    expect((await stat(dir)).mode & 0o777).toBe(0o700);
    expect((await stat(file)).mode & 0o777).toBe(0o600);
    const other = "00000000-0000-4000-8000-000000000000";
    await symlink(file, join(dir, `${other}.json`));
    expect(await rejectionOf(files.read(other, FILE))).toBeInstanceOf(Error);
  });

  it("keeps each file under its own ID", async () => {
    const dir = join(await mkdtemp(join(tmpdir(), "dipper-files-")), "f");
    const files = folderFiles(dir);
    const ids = await Promise.all([files.keep(FILE), files.keep(FILE)]);
    expect(new Set(ids).size).toBe(2);
    expect(await readdir(dir)).toHaveLength(2);
  });
});
