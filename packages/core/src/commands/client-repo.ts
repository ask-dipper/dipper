// A made-up client repo in a temporary folder, for tests of commands that change app files. With
// history, it is its own git repo, where each change commits. Without, only the file changes. Also a
// copy of the fixture client, Acme, which other packages' tests reach through core's index.
import { cp, mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join, parse } from "node:path";
import { fileURLToPath } from "node:url";
import { findPerson } from "../access/access.ts";
import { git } from "../repo/git.ts";
import { failure, type Context } from "../command.ts";
import type { CubeConnection } from "../cube/client.ts";
import { testContext } from "../test/context.ts";

export const ACCESS = `people:
  - { email: maya@acme.com, role: editor, admin: true, groups: [finance] }
  - { email: li@acme.com, role: editor, groups: [finance] }
  - { email: omar@acme.com, role: developer, groups: [finance, marketing] }
  - { email: sam@acme.com, role: viewer, groups: [finance] }
  - { email: nia@acme.com, role: viewer, admin: true }
  - { email: ana@acme.com, role: editor, groups: [marketing] }
groups: { finance: Margins, marketing: Ads }
`;

/** An app li owns and the finance group sees. Only finance can query orders.cogs. */
export const SALES = `# What sold each week.
id: sales
title: Weekly sales
owner: li@acme.com
access: { visibility: restricted, groups: [finance] }
datasets:
  totals: { measures: [orders.count, orders.cogs] }
layout:
  - { id: orders, type: kpi, at: { x: 0, y: 0, w: 12, h: 8 }, dataset: totals, field: orders.count }
`;

/** The instant every command in these tests runs at. */
export const NOW = "2026-11-18T14:00:00.000Z";

/** Who commits what a test sets up. */
const SETUP = ["-c", "user.name=Setup", "-c", "user.email=setup@acme.com"];

/** Each repo a test file builds, by what it holds, built once and copied for every test. */
const built = new Map<string, Promise<string>>();

/**
 * A fresh copy of the repo `build` makes, which is built the first time the key is asked for. A
 * repo with history takes several git runs to build, and a copy takes none, so tests that each
 * start from the same repo don't each run git to build it.
 */
export async function copyOfRepo(key: string, build: () => Promise<string>): Promise<string> {
  const original = built.get(key) ?? build();
  built.set(key, original);
  const repoDir = await mkdtemp(join(tmpdir(), "dipper-settings-"));
  await cp(await original, repoDir, { recursive: true });
  return repoDir;
}

/** A client repo with the sales app. With `history`, it is its own git repo, committed once. */
export async function clientRepo(history: boolean, app = SALES): Promise<string> {
  if (history) {
    return copyOfRepo(`client\0${app}`, async () => {
      const repoDir = await clientRepo(false, app);
      await git(repoDir, ["init", "--quiet"]);
      // copyOfRepo also copies .git. A background maintenance.lock can vanish mid-copy.
      await git(repoDir, ["config", "--local", "maintenance.auto", "false"]);
      await git(repoDir, ["add", "."]);
      await git(repoDir, [...SETUP, "commit", "--quiet", "--message=Start"]);
      return repoDir;
    });
  }
  const repoDir = await mkdtemp(join(tmpdir(), "dipper-settings-"));
  await mkdir(join(repoDir, "apps", "sales"), { recursive: true });
  await writeFile(join(repoDir, "access.yaml"), ACCESS);
  await writeFile(join(repoDir, "apps", "sales", "app.yaml"), app);
  return repoDir;
}

/**
 * A client repo with one more file at its top, such as events.yaml. With `history`, a second commit
 * adds the file, with a message that names it without its ending: "Add events".
 */
export async function clientRepoWith(
  file: string,
  text: string,
  history: boolean,
): Promise<string> {
  const repoDir = await clientRepo(history);
  await writeFile(join(repoDir, file), text);
  if (history) {
    await git(repoDir, ["add", file]);
    const message = `--message=Add ${parse(file).name}`;
    await git(repoDir, [...SETUP, "commit", "--quiet", message]);
  }
  return repoDir;
}

const FIXTURE = fileURLToPath(new URL("../../../../fixtures/client", import.meta.url));

/**
 * A copy of fixtures/client in a temporary folder. With `contactDetails`, the weekly-sales app's
 * description holds an email address and a phone number, to check the masking.
 */
export async function fixtureRepo({ contactDetails = false } = {}): Promise<string> {
  const repoDir = await mkdtemp(join(tmpdir(), "dipper-fixture-"));
  // Python's tests import the generator while these run, and write bytecode files that come and go.
  const kept = (source: string): boolean => basename(source) !== "__pycache__";
  await cp(FIXTURE, repoDir, { recursive: true, filter: kept });
  if (contactDetails) {
    const appFile = join(repoDir, "apps", "weekly-sales", "app.yaml");
    const app = await readFile(appFile, "utf8");
    await writeFile(
      appFile,
      app.replace(
        "title: Weekly sales\n",
        "title: Weekly sales\ndescription: Ask sam@acme.com or call 555-123-4567.\n",
      ),
    );
  }
  return repoDir;
}

/** The context of a person in ACCESS, running a command from the CLI. */
export function contextIn(repoDir: string, email: string, cube: CubeConnection): Context {
  return testContext({
    person: findPerson(ACCESS, email),
    cube,
    repoDir,
    now: () => new Date(NOW),
  });
}

/** Dipper's support account, which ACCESS leaves out, running a command from the CLI. */
export function supportContext(repoDir: string, cube: CubeConnection): Context {
  const access = ACCESS.replace(
    "\ngroups:",
    "\n  - { email: support@dipper.dev, role: developer, support: true }\ngroups:",
  );
  return testContext({
    person: findPerson(access, "support@dipper.dev"),
    cube,
    repoDir,
    now: () => new Date(NOW),
  });
}

/** The text of the sales app's file. */
export async function fileIn(repoDir: string): Promise<string> {
  return readFile(join(repoDir, "apps", "sales", "app.yaml"), "utf8");
}

/** Each commit's author and message, newest first. */
export async function logOf(repoDir: string): Promise<string[]> {
  return (await git(repoDir, ["log", "--format=%ae: %s"])).trim().split("\n");
}

/** A failed envelope, as a command answers. */
export const failed = failure;

/** What an editor who neither owns a locked app nor is an admin is told. */
export const LOCKED = failed(
  "forbidden",
  "Weekly sales is locked, so only its owner and admins can change it.",
);
