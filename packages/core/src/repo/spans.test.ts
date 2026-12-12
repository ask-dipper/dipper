import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import * as real from "./git.ts";
import { keptSpans } from "./spans.ts";

vi.mock("./git.ts", { spy: true });

/** A temporary git repo with no commits. */
async function tempRepo(): Promise<string> {
  const repoDir = await mkdtemp(join(tmpdir(), "dipper-spans-"));
  await real.git(repoDir, ["init", "--quiet"]);
  return repoDir;
}

const NOTES = join("apps", "notes", "app.yaml");
const SALES = join("apps", "sales", "app.yaml");

/** Commits the files as the author on the date, and returns the commit. */
async function commit(repoDir: string, author: string, date: string, files: readonly string[]) {
  for (const file of files) {
    await mkdir(join(repoDir, dirname(file)), { recursive: true });
    await writeFile(join(repoDir, file), `${date}\n`);
  }
  await real.git(repoDir, ["add", "--", ...files]);
  const as = ["-c", "user.name=Dipper", "-c", "user.email=dipper@localhost"];
  const by = `--author=${author} <${author}>`;
  await real.git(repoDir, [...as, "commit", "--quiet", by, `--date=${date}`, "-m", "Change"]);
  return (await real.git(repoDir, ["rev-parse", "HEAD"])).trim();
}

/** What one walk of the whole history reads, which kept spans must always match. */
async function walked(repoDir: string) {
  const spans = await real.commitSpans(repoDir, "apps");
  vi.mocked(real.commitSpans).mockClear();
  return spans;
}

describe("kept spans", () => {
  beforeEach(() => {
    vi.mocked(real.commitSpans).mockClear();
  });

  it("checks the root and revision together and never uses a parent repo's history", async () => {
    const repoDir = await tempRepo();
    await commit(repoDir, "maya@acme.com", "2026-03-02T09:00:00Z", [NOTES]);
    vi.mocked(real.revParseAtRoot).mockClear();
    vi.mocked(real.headCommit).mockClear();
    const spans = await keptSpans(repoDir, "apps");
    expect(spans.has(NOTES)).toBe(true);
    expect(real.revParseAtRoot).toHaveBeenCalledOnce();
    expect(real.headCommit).not.toHaveBeenCalled();
    await expect(keptSpans(join(repoDir, "apps"), "apps")).resolves.toEqual(new Map());
    expect(real.commitSpans).toHaveBeenCalledOnce();
  });

  it("shares an in-flight walk of the same commit and retries after failure", async () => {
    const repoDir = await tempRepo();
    const head = await commit(repoDir, "maya@acme.com", "2026-03-02T09:00:00Z", [NOTES]);
    vi.mocked(real.revParseAtRoot).mockResolvedValueOnce([head]).mockResolvedValueOnce([head]);
    const error = new Error("git log failed");
    vi.mocked(real.commitSpans).mockRejectedValueOnce(error);
    const attempts = [keptSpans(repoDir, "apps"), keptSpans(repoDir, "apps")];
    await expect(Promise.allSettled(attempts)).resolves.toEqual([
      { status: "rejected", reason: error },
      { status: "rejected", reason: error },
    ]);
    expect(real.commitSpans).toHaveBeenCalledOnce();
    expect((await keptSpans(repoDir, "apps")).has(NOTES)).toBe(true);
    expect(real.commitSpans).toHaveBeenCalledTimes(2);
  });

  it("reads the history once, and again only once there is a new commit", async () => {
    const repoDir = await tempRepo();
    await commit(repoDir, "maya@acme.com", "2026-03-02T09:00:00Z", [NOTES, SALES]);
    const first = await keptSpans(repoDir, "apps");
    await expect(keptSpans(repoDir, "apps")).resolves.toEqual(first);
    expect(real.commitSpans).toHaveBeenCalledTimes(1);
    expect(first).toEqual(await walked(repoDir));
  });

  it("reads only the commits since the last list, and shows them", async () => {
    const repoDir = await tempRepo();
    const before = await commit(repoDir, "maya@acme.com", "2026-03-02T09:00:00Z", [NOTES]);
    await keptSpans(repoDir, "apps");
    const after = await commit(repoDir, "sam@acme.com", "2026-05-04T10:30:00Z", [NOTES, SALES]);
    vi.mocked(real.commitSpans).mockClear();
    const spans = await keptSpans(repoDir, "apps");
    expect(real.commitSpans).toHaveBeenCalledExactlyOnceWith(
      repoDir,
      "apps",
      `${before}..${after}`,
    );
    expect(spans.get(NOTES)).toEqual({
      since: "2026-03-02T09:00:00.000Z",
      at: "2026-05-04T10:30:00.000Z",
      by: "sam@acme.com",
    });
    expect(spans).toEqual(await walked(repoDir));
  });

  it("reads the whole history again when HEAD moves somewhere that doesn't follow on", async () => {
    const repoDir = await tempRepo();
    await commit(repoDir, "maya@acme.com", "2026-03-02T09:00:00Z", [NOTES]);
    await commit(repoDir, "sam@acme.com", "2026-05-04T10:30:00Z", [SALES]);
    await keptSpans(repoDir, "apps");
    await real.git(repoDir, ["checkout", "--quiet", "-b", "other", "HEAD~1"]);
    const head = await commit(repoDir, "ana@acme.com", "2026-06-01T08:00:00Z", [NOTES]);
    vi.mocked(real.commitSpans).mockClear();
    const spans = await keptSpans(repoDir, "apps");
    expect(real.commitSpans).toHaveBeenCalledExactlyOnceWith(repoDir, "apps", head);
    expect(spans.has(SALES)).toBe(false);
    expect(spans).toEqual(await walked(repoDir));
  });

  it("has none in a repo with no commits", async () => {
    await expect(keptSpans(await tempRepo(), "apps")).resolves.toEqual(new Map());
  });
});
