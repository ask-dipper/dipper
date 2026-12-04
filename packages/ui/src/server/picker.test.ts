// The picker on this machine: a developer views and changes things as anyone in access.yaml, held
// to their role and to Lock, and never reaches tokens. A copy of the fixture client, made its own
// git repo in a temporary folder, takes the changes.
import { execFileSync } from "node:child_process";
import { cp, mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { callJson } from "../../test/server/http-harness.ts";
import {
  closeServers,
  repoDir as fixtureRepo,
  startTestServer,
  testConfig,
} from "../../test/server/server-harness.ts";

let repoDir: string;
let port: number;

/**
 * Runs git in the copy, as the fixed person who set it up. The repo is named on the command line,
 * since a git hook running these tests sets GIT_DIR to Dipper's own repo.
 */
const git = (args: readonly string[]) =>
  execFileSync(
    "git",
    [
      `--git-dir=${join(repoDir, ".git")}`,
      `--work-tree=${repoDir}`,
      "-c",
      "user.name=Setup",
      "-c",
      "user.email=setup@acme.com",
      ...args,
    ],
    { cwd: repoDir, encoding: "utf8" },
  );

beforeAll(async () => {
  repoDir = await mkdtemp(join(tmpdir(), "dipper-picker-"));
  // Dipper reads none of the data code, which runs from the fixture.
  const data = new Set(["transform", "orchestration"].map((dir) => join(fixtureRepo, dir)));
  await cp(fixtureRepo, repoDir, { recursive: true, filter: (source) => !data.has(source) });
  git(["init", "--quiet"]);
  git(["add", "."]);
  git(["commit", "--quiet", "--message=Start"]);
  ({ port } = await startTestServer({}, testConfig({ repoDir })));
});

afterAll(closeServers);

/** POSTs a command as the picked person, and reads the reply's status and envelope. */
async function run(name: string, as: string, body: object, origin?: string) {
  const headers = origin === undefined ? {} : { origin };
  return callJson(port, `/api/commands/${name}`, { as, body, headers });
}

const forbidden = { ok: false, error: { code: "forbidden" } };

describe("the picker on this machine", () => {
  it("runs a write command as the picked person, who commits it", async () => {
    const input = { app: "weekly-sales", title: "Sales by week" };
    await expect(run("app.set", "maya@acme.com", input)).resolves.toMatchObject({
      body: { ok: true, result: { title: "Sales by week", updatedBy: "maya@acme.com" } },
    });
    expect(git(["log", "-1", "--format=%ae: %s"])).toBe(
      'maya@acme.com: Rename app "Weekly sales" to "Sales by week"\n',
    );
  });

  it("never reaches tokens, which only someone signed in manages", async () => {
    await expect(
      run("token.create", "maya@acme.com", { name: "Script", days: 7 }),
    ).resolves.toMatchObject({ body: forbidden });
    await expect(run("token.list", "maya@acme.com", {})).resolves.toMatchObject({
      body: forbidden,
    });
  });
});
