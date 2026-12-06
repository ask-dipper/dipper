import { open, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import { clientRepo, clientRepoWith, fileIn, SALES } from "../commands/client-repo.ts";
import { fakeCube } from "../test/fake-cube.ts";
import { changeRepoFile } from "../change-repo.ts";
import { git } from "./git.ts";

vi.mock("node:fs/promises", { spy: true });

const { as } = fakeCube();

it("leaves a clean working tree when the second write fails", async () => {
  const repoDir = await clientRepo(true);
  const head = await git(repoDir, ["rev-parse", "HEAD"]);
  const context = as("maya@acme.com", repoDir);
  // Both paths start out missing. The first write makes the second path's parent a file.
  await expect(
    changeRepoFile(context, "notes/drafts/note", () => ({
      text: "first",
      also: [{ file: "notes/drafts/note/child", text: "second" }],
      message: "Write two notes",
      result: undefined,
    })),
  ).rejects.toMatchObject({ code: "EEXIST" });

  await expect(readFile(join(repoDir, "notes"))).rejects.toMatchObject({ code: "ENOENT" });
  await expect(git(repoDir, ["status", "--porcelain"])).resolves.toBe("");
  await expect(git(repoDir, ["rev-parse", "HEAD"])).resolves.toBe(head);
});

it.each([true, false])("restores edited and deleted files (Git history: %s)", async (history) => {
  const repoDir = await clientRepoWith("notes.txt", "committed notes", history);
  const note = join(repoDir, "notes.txt");
  await writeFile(note, "unsaved notes");
  await expect(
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
  ).rejects.toMatchObject({ code: "EEXIST" });

  await expect(readFile(note, "utf8")).resolves.toBe("unsaved notes");
  await expect(fileIn(repoDir)).resolves.toBe(SALES);
  await expect(readFile(join(repoDir, "blocker"))).rejects.toMatchObject({ code: "ENOENT" });
});

it("restores the failing file when opening it has already truncated it", async () => {
  const repoDir = await clientRepoWith("notes.txt", "original", true);
  const { open: openFile } = await vi.importActual<{ open: typeof open }>("node:fs/promises");
  const failure = new Error("disk full");
  vi.mocked(open).mockImplementationOnce(async (path, flags) => {
    const handle = await openFile(path, flags);
    vi.spyOn(handle, "writeFile").mockRejectedValueOnce(failure);
    return handle;
  });

  await expect(
    changeRepoFile(as("maya@acme.com", repoDir), "notes.txt", () => ({
      text: "replacement",
      message: "Update notes",
      result: undefined,
    })),
  ).rejects.toBe(failure);
  await expect(readFile(join(repoDir, "notes.txt"), "utf8")).resolves.toBe("original");
  await expect(git(repoDir, ["status", "--porcelain"])).resolves.toBe("");
});

it("continues restoring files when one restoration fails", async () => {
  const repoDir = await clientRepoWith("notes.txt", "original", true);
  const failure = new Error("disk full during rollback");
  const change = changeRepoFile(as("maya@acme.com", repoDir), "notes.txt", () => {
    // The second edit deletes a file. Its restoration needs a write during rollback.
    vi.mocked(writeFile).mockRejectedValueOnce(failure);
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

  await expect(change).rejects.toMatchObject({
    cause: { code: "EEXIST" },
    errors: [expect.objectContaining({ code: "EEXIST" }), failure],
  });
  await expect(readFile(join(repoDir, "notes.txt"), "utf8")).resolves.toBe("original");
  await expect(git(repoDir, ["status", "--porcelain"])).resolves.toBe(" D apps/sales/app.yaml\n");
});
