import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { gitEnv } from "../config.ts";
import { commitFile, commitSpans, fileAt, git, isGitRoot } from "./git.ts";

/** A temporary git repo with one file, not yet committed. */
async function tempRepo(): Promise<string> {
  const repoDir = await mkdtemp(join(tmpdir(), "dipper-git-"));
  await git(repoDir, ["init", "--quiet"]);
  await mkdir(join(repoDir, "apps", "notes"), { recursive: true });
  await writeFile(join(repoDir, "apps", "notes", "app.yaml"), "id: notes\n");
  return repoDir;
}

const FILE = join("apps", "notes", "app.yaml");

/** Commits this many files under apps/ in one commit, quickly, through git fast-import. */
async function commitMany(repoDir: string, count: number): Promise<void> {
  const branch = (await git(repoDir, ["symbolic-ref", "HEAD"])).trim();
  // Long paths make the log large with few files. The folders are the same for every file, so
  // Git makes one tree per folder, not one per file.
  const folders = Array.from(
    { length: 4 },
    (_, depth) => `${String(depth)}${"-long-folder".repeat(20)}`,
  );
  const name = (index: number) => `apps/${folders.join("/")}/${String(index)}.yaml`;
  const files = Array.from({ length: count }, (_, index) => `M 100644 :1 ${name(index)}`);
  const stream = [
    "blob\nmark :1\ndata 10\nid: notes\n",
    `commit ${branch}\nauthor Maya <maya@acme.com> 1772442000 +0000`,
    "committer Dipper <dipper@localhost> 1772442000 +0000\ndata 4\nMany",
    ...files,
    "",
  ].join("\n");
  execFileSync("git", ["fast-import", "--quiet"], { cwd: repoDir, input: stream });
}

async function spanOf(repoDir: string) {
  return (await commitSpans(repoDir, FILE)).get(FILE);
}

describe("git in the client repo", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("runs without the variables a git hook sets", () => {
    expect(gitEnv({ PATH: "/bin", GIT_DIR: "/elsewhere/.git", GIT_INDEX_FILE: "index" })).toEqual({
      PATH: "/bin",
    });
  });

  it("knows a repo's root from a folder inside one, and from no repo", async () => {
    const repoDir = await tempRepo();
    await expect(isGitRoot(repoDir)).resolves.toBe(true);
    await expect(isGitRoot(join(repoDir, "apps"))).resolves.toBe(false);
    await expect(isGitRoot(await mkdtemp(join(tmpdir(), "dipper-git-")))).resolves.toBe(false);
    await expect(isGitRoot(join(repoDir, "missing"))).resolves.toBe(false);
  });

  it("commits one file as the person, and leaves other changes alone", async () => {
    const repoDir = await tempRepo();
    await writeFile(join(repoDir, "other.txt"), "staged");
    await git(repoDir, ["add", "other.txt"]);
    await expect(spanOf(repoDir)).resolves.toBeUndefined();
    await commitFile(repoDir, FILE, { author: "maya@acme.com", message: 'Archive app "Notes"' });
    await expect(git(repoDir, ["log", "--format=%an <%ae> %cn: %s", "--name-only"])).resolves.toBe(
      'maya@acme.com <maya@acme.com> Dipper: Archive app "Notes"\n\napps/notes/app.yaml\n',
    );
    await expect(git(repoDir, ["status", "--porcelain"])).resolves.toBe("A  other.txt\n");
    const last = await spanOf(repoDir);
    expect(last?.by).toBe("maya@acme.com");
    expect(last?.at).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.000Z$/);
  });

  it("reads every file's first and last commits under a folder in one walk", async () => {
    const repoDir = await tempRepo();
    const other = join("apps", "sales plan", "app.yaml");
    const commit = async (author: string, date: string, files: readonly string[]) => {
      for (const file of files) {
        await mkdir(join(repoDir, file, ".."), { recursive: true });
        await writeFile(join(repoDir, file), `${date}\n`);
      }
      await git(repoDir, ["add", "--", ...files]);
      const as = ["-c", "user.name=Dipper", "-c", "user.email=dipper@localhost"];
      const by = `--author=${author} <${author}>`;
      await git(repoDir, [...as, "commit", "--quiet", by, `--date=${date}`, "-m", "Change"]);
    };
    await commit("maya@acme.com", "2026-03-02T09:00:00Z", [FILE, other]);
    await commit("sam@acme.com", "2026-05-04T10:30:00Z", [FILE]);
    await commit("ana@acme.com", "2026-06-01T08:00:00Z", ["README.md"]);
    await expect(commitSpans(repoDir, "apps")).resolves.toEqual(
      new Map([
        [
          FILE,
          { since: "2026-03-02T09:00:00.000Z", at: "2026-05-04T10:30:00.000Z", by: "sam@acme.com" },
        ],
        [
          other,
          {
            since: "2026-03-02T09:00:00.000Z",
            at: "2026-03-02T09:00:00.000Z",
            by: "maya@acme.com",
          },
        ],
      ]),
    );
  });

  it("reads a history whose log runs past 1 MB", async () => {
    const repoDir = await tempRepo();
    await commitMany(repoDir, 1_200);
    const spans = await commitSpans(repoDir, "apps");
    expect(spans.size).toBe(1_200);
    expect([...spans.keys()].join("\0").length).toBeGreaterThan(1024 * 1024);
  });

  it("reads a committed file over 1 MB", async () => {
    const repoDir = await tempRepo();
    const text = "x".repeat(2_000_000);
    await writeFile(join(repoDir, FILE), text);
    await commitFile(repoDir, FILE, { author: "maya@acme.com", message: "Big" });
    await expect(fileAt(repoDir, "HEAD", FILE)).resolves.toBe(text);
    await expect(fileAt(repoDir, "HEAD", "apps/missing.yaml")).resolves.toBeUndefined();
  });

  it("gives up on git that runs too long, with an error that says so", async () => {
    const wait = ["-c", "alias.wait=!sleep 5", "wait"];
    const slow = git(await tempRepo(), wait, {}, { timeoutMs: 200 });
    await expect(slow).rejects.toMatchObject({ code: "upstream", message: /didn't finish/ });
  });

  it("fails, instead of answering no, when git isn't installed", async () => {
    const repoDir = await tempRepo();
    vi.stubEnv("PATH", join(repoDir, "no-git-here"));
    const notSetUp = { code: "not_set_up" };
    await expect(isGitRoot(repoDir)).rejects.toMatchObject(notSetUp);
    await expect(fileAt(repoDir, "HEAD", FILE)).rejects.toMatchObject(notSetUp);
    await expect(commitSpans(repoDir, "apps")).rejects.toMatchObject(notSetUp);
  });

  it("has no spans in a repo with no commits", async () => {
    await expect(commitSpans(await tempRepo(), "apps")).resolves.toEqual(new Map());
  });

  it("tries again while someone's own git holds the index, and gives up after a few tries", async () => {
    const repoDir = await tempRepo();
    const indexLock = join(repoDir, ".git", "index.lock");
    await writeFile(indexLock, "");
    const waits: number[] = [];
    const commit = { author: "maya@acme.com", message: 'Archive app "Notes"' };
    await commitFile(repoDir, FILE, commit, async (ms) => {
      waits.push(ms);
      if (waits.length === 2) {
        await rm(indexLock);
      }
    });
    expect(waits).toHaveLength(2);
    await expect(spanOf(repoDir)).resolves.toMatchObject({ by: "maya@acme.com" });
    await writeFile(join(repoDir, FILE), "id: notes\ntitle: Notes\n");
    await writeFile(indexLock, "");
    waits.length = 0;
    const tries = commitFile(repoDir, FILE, commit, async (ms) => {
      waits.push(ms);
      return Promise.resolve();
    });
    await expect(tries).rejects.toThrow("index.lock");
    expect(waits).toEqual([200, 400]);
  });

  it("doesn't try again when git refuses for another reason", async () => {
    const repoDir = await tempRepo();
    const waits: number[] = [];
    const commit = { author: "maya@acme.com", message: "Nothing" };
    const missing = commitFile(repoDir, join("apps", "missing.yaml"), commit, async (ms) => {
      waits.push(ms);
      return Promise.resolve();
    });
    await expect(missing).rejects.toThrow();
    expect(waits).toEqual([]);
  });
});
