import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, it, vi } from "bun:test";
import { rejectionOf } from "../../../../scripts/test/rejection.ts";
import { clientRepo, clientRepoWith, fileIn, SALES } from "../commands/client-repo.ts";
import { fakeCube } from "../test/fake-cube.ts";
import { changeRepoFile } from "../change-repo.ts";
import { git } from "./git.ts";

import * as files from "node:fs/promises";

const { as } = fakeCube();

it("leaves a clean working tree when the second write fails", async () => {
  const repoDir = await clientRepo(true);
  const head = await git(repoDir, ["rev-parse", "HEAD"]);
  const context = as("maya@acme.com", repoDir);
  // Both paths start out missing. The first write makes the second path's parent a file.
  expect(
    await rejectionOf(
      changeRepoFile(context, "notes/drafts/note", () => ({
        text: "first",
        also: [{ file: "notes/drafts/note/child", text: "second" }],
        message: "Write two notes",
        result: undefined,
      })),
    ),
  ).toMatchObject({ code: "EEXIST" });

  expect(await rejectionOf(readFile(join(repoDir, "notes")))).toMatchObject({ code: "ENOENT" });
  expect(await git(repoDir, ["status", "--porcelain"])).toBe("");
  expect(await git(repoDir, ["rev-parse", "HEAD"])).toBe(head);
});

it.each([true, false])("restores edited and deleted files (Git history: %s)", async (history) => {
  const repoDir = await clientRepoWith("notes.txt", "committed notes", history);
  const note = join(repoDir, "notes.txt");
  await writeFile(note, "unsaved notes");
  expect(
    await rejectionOf(
      changeRepoFile(as("maya@acme.com", repoDir), "notes.txt", () => ({
        text: "replacement",
        also: [
          { file: "apps/sales/app.yaml", text: undefined },
          { file: "blocker", text: "file" },
          { file: "blocker/child", text: "child" },
        ],
        message: "Update notes and sales",
        result: undefined,
      })),
    ),
  ).toMatchObject({ code: "EEXIST" });

  expect(await readFile(note, "utf8")).toBe("unsaved notes");
  expect(await fileIn(repoDir)).toBe(SALES);
  expect(await rejectionOf(readFile(join(repoDir, "blocker")))).toMatchObject({ code: "ENOENT" });
});

it("restores the failing file when opening it has already truncated it", async () => {
  const repoDir = await clientRepoWith("notes.txt", "original", true);
  const openFile = files.open;
  const failure = new Error("disk full");
  vi.spyOn(files, "open").mockImplementationOnce(async (path, flags) => {
    const handle = await openFile(path, flags);
    vi.spyOn(handle, "writeFile").mockRejectedValueOnce(failure);
    return handle;
  });

  expect(
    await rejectionOf(
      changeRepoFile(as("maya@acme.com", repoDir), "notes.txt", () => ({
        text: "replacement",
        message: "Update notes",
        result: undefined,
      })),
    ),
  ).toBe(failure);
  expect(await readFile(join(repoDir, "notes.txt"), "utf8")).toBe("original");
  expect(await git(repoDir, ["status", "--porcelain"])).toBe("");
});

it("continues restoring files when one restoration fails", async () => {
  const repoDir = await clientRepoWith("notes.txt", "original", true);
  const failure = new Error("disk full during rollback");
  const change = changeRepoFile(as("maya@acme.com", repoDir), "notes.txt", () => {
    // The second edit deletes a file. Its restoration needs a write during rollback.
    vi.spyOn(files, "writeFile").mockRejectedValueOnce(failure);
    return {
      text: "replacement",
      also: [
        { file: "apps/sales/app.yaml", text: undefined },
        { file: "blocker", text: "file" },
        { file: "blocker/child", text: "child" },
      ],
      message: "Update notes and sales",
      result: undefined,
    };
  });

  expect(await rejectionOf(change)).toMatchObject({
    cause: { code: "EEXIST" },
    errors: [expect.objectContaining({ code: "EEXIST" }), failure],
  });
  expect(await readFile(join(repoDir, "notes.txt"), "utf8")).toBe("original");
  expect(await git(repoDir, ["status", "--porcelain"])).toBe(" D apps/sales/app.yaml\n");
});
