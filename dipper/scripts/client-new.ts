// `pnpm client:new <folder>`: a new client's repo, which the connector library and the app both run
// (concept/client-zero.md#a-new-client). It writes the starting files, makes the folder its own
// git repo with one first commit, and says what is left: the .env, the warehouse, and the stacks.
// It never overwrites a folder that holds anything.
import { chmod, mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { hostname } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { isTimeZone } from "@dipper/core";
import { readVersion } from "./checks/changelog.ts";
import { git, ROOT } from "./checks/files.ts";
import { filesFor, type NewClient } from "./client-new/files.ts";
import { generateAtRelease } from "./client-new/released.ts";

/**
 * The connector version a new client pins until it upgrades: the latest release at the Dipper
 * release it pins, whose generator writes the files.
 */
const readToolkit = async (): Promise<string> =>
  readVersion(await readFile(resolve(import.meta.dirname, "../../connectors/VERSION"), "utf8"));
/**
 * The Dipper release a new client pins until it upgrades: this checkout's VERSION, which names the
 * latest release (docs/release-policy.md).
 */
const DIPPER = readVersion(await readFile(resolve(import.meta.dirname, "../VERSION"), "utf8"));

/** This machine's short host name, as `hostname -s` gives it: the one a new client runs on. */
const HOST = hostname().split(".")[0] ?? "";

const NAME = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/u;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/u;

/** What `pnpm client:new` was asked for, before it is checked. */
export interface Asked {
  readonly folder: string;
  readonly timezone?: string;
  readonly admin?: string;
  readonly offset?: string;
  readonly warehouse?: string;
  /** The MotherDuck database the client's data is in. */
  readonly database?: string;
  readonly adminRole?: string;
}

function clientBasics(
  asked: Asked,
  name: string,
): Pick<NewClient, "timezone" | "admin" | "offset"> | string {
  const { timezone = "", admin = "", offset = "" } = asked;
  if (!NAME.test(name)) {
    return `Name the folder in lowercase with dashes, such as beta-blankets: ${name} isn't.`;
  }
  if (timezone === "" || !isTimeZone(timezone)) {
    return "Give --timezone an IANA time zone, such as America/Los_Angeles.";
  }
  if (!EMAIL.test(admin)) {
    return "Give --admin the first admin's email.";
  }
  return /^[1-9][0-9]?$/u.test(offset)
    ? { timezone, admin, offset: Number(offset) }
    : "Give --offset a number from 1 to 99 that no other client's stack uses.";
}

/** A MotherDuck database's name and nothing more, as Dipper reads it from Cube's settings. */
const DATABASE = /^[A-Za-z_][A-Za-z0-9_$]*$/u;

/** The warehouse asked for, with MotherDuck's database, or why it can't be used. */
function warehouseFrom({
  warehouse = "snowflake",
  database,
}: Asked): Pick<NewClient, "warehouse" | "database"> | string {
  if (warehouse === "motherduck") {
    return database !== undefined && DATABASE.test(database)
      ? { warehouse, database }
      : "Give --database the MotherDuck database's name, such as beta_blankets.";
  }
  if (warehouse !== "ducklake" && warehouse !== "snowflake") {
    return "Give --warehouse ducklake, motherduck, or snowflake.";
  }
  return database === undefined
    ? { warehouse }
    : "Give --database only with --warehouse motherduck.";
}

/** The new client the choices describe, pinned to a toolkit version, or why they can't be used. */
export function clientFrom(asked: Asked, toolkit: string): NewClient | string {
  const name = basename(resolve(asked.folder));
  const basics = clientBasics(asked, name);
  if (typeof basics === "string") {
    return basics;
  }
  const warehouse = warehouseFrom(asked);
  if (typeof warehouse === "string") {
    return warehouse;
  }
  const { adminRole = "developer" } = asked;
  if (adminRole !== "viewer" && adminRole !== "editor" && adminRole !== "developer") {
    return "Give --admin-role viewer, editor, or developer.";
  }
  return { ...basics, name, toolkit, dipper: DIPPER, host: HOST, ...warehouse, adminRole };
}

/** A release tag in this checkout: what kind of object it is, and the VERSION at it, if any. */
export interface ReleaseTag {
  readonly kind: string;
  readonly version: string | undefined;
}

/**
 * Why a new client can't pin this Dipper version, given its tag v<version> in this checkout, for
 * the same reasons `pnpm client:restart` would refuse the pin.
 */
export function pinProblem(version: string, tag: ReleaseTag | undefined): string | undefined {
  const name = `v${version}`;
  if (tag === undefined) {
    return `This checkout has no release tag ${name} for VERSION. Run git fetch origin tag ${name}, or release it first (docs/release-policy.md).`;
  }
  if (tag.kind !== "tag") {
    return `${name} is not an annotated release tag.`;
  }
  if (tag.version === undefined) {
    return `${name} has no dipper/VERSION, so it is from before Dipper moved into dipper/. Make the client once a later release is out.`;
  }
  return tag.version === version
    ? undefined
    : `VERSION at ${name} is not ${version}, so it is not that release.`;
}

/** Runs git here, or returns undefined when it fails. */
function gitOrUndefined(args: readonly string[]): string | undefined {
  try {
    return git(args, { quiet: true });
  } catch {
    // git fails when the tag, or VERSION at it, isn't there.
    return undefined;
  }
}

/** The tag in this checkout, or undefined when there is none. */
function releaseTag(name: string): ReleaseTag | undefined {
  const kind = gitOrUndefined(["cat-file", "-t", `refs/tags/${name}`])?.trim();
  if (kind === undefined) {
    return undefined;
  }
  const show = gitOrUndefined(["show", `refs/tags/${name}:./VERSION`]);
  const version = show === undefined ? undefined : readVersion(show);
  return { kind, version };
}

async function isEmptyOrMissing(folder: string): Promise<boolean> {
  try {
    return (await readdir(folder)).length === 0;
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") {
      return true;
    }
    throw error;
  }
}

/** Writes the client's repo into the folder and commits it once. Refuses a folder with files. */
export async function makeClientRepo(folder: string, client: NewClient): Promise<void> {
  const target = resolve(folder);
  if (!(await isEmptyOrMissing(target))) {
    throw new Error(`${target} holds files already. Name a new or empty folder.`);
  }
  for (const [path, text] of Object.entries(filesFor(client))) {
    const file = join(target, path);
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, text);
  }
  await chmod(join(target, "check"), 0o755);
  const inRepo = [`--git-dir=${join(target, ".git")}`, `--work-tree=${target}`];
  const as = ["-c", "user.name=Dipper", "-c", `user.email=${client.admin}`];
  git([...inRepo, "init", "--quiet", "--initial-branch=main"], { quiet: true });
  git([...inRepo, "add", "--all"]);
  git([...inRepo, ...as, "commit", "--quiet", `--message=Start ${client.name}'s client repo`]);
}

const USAGE =
  "Usage: pnpm client:new <folder> --timezone <IANA zone> --admin <email> --offset <1-99>\n" +
  "       [--warehouse ducklake|motherduck|snowflake] [--database <MotherDuck database>]\n" +
  "       [--admin-role viewer|editor|developer]";

const NEXT = (folder: string) => `Made ${folder} and committed it. What is left:
  1. Copy ${folder}/.env.example to .env and fill it in.
  2. Put connectors.env in place (docs/new-client.md) and run
     pnpm client:restart ${folder}
  3. Have a developer ask Dipper to build a reporting table and define its metrics.`;

function refuse(message: string): 2 {
  console.error(message);
  return 2;
}

async function main(args: readonly string[]): Promise<number> {
  const { values, positionals, tokens } = parseArgs({
    args: [...args],
    allowPositionals: true,
    tokens: true,
    options: {
      timezone: { type: "string" },
      admin: { type: "string" },
      offset: { type: "string" },
      warehouse: { type: "string" },
      database: { type: "string" },
      "admin-role": { type: "string" },
    },
  });
  const folderToken = tokens.find((token) => token.kind === "positional");
  if (folderToken === undefined || positionals.length !== 1) {
    return refuse(USAGE);
  }
  const folder = folderToken.value;
  const { "admin-role": adminRole, ...choices } = values;
  const client = clientFrom(
    { folder, ...choices, ...(adminRole === undefined ? {} : { adminRole }) },
    await readToolkit(),
  );
  if (typeof client === "string") {
    return refuse(`${client}\n${USAGE}`);
  }
  const pin = pinProblem(client.dipper, releaseTag(`v${client.dipper}`));
  if (pin !== undefined) {
    return refuse(pin);
  }
  if (!(await isEmptyOrMissing(resolve(folder)))) {
    return refuse(`${resolve(folder)} holds files already. Name a new or empty folder.`);
  }
  const revision = git(["rev-parse", `refs/tags/v${client.dipper}^{commit}`]).trim();
  if (git(["rev-parse", "HEAD"]).trim() !== revision || git(["status", "--porcelain"]) !== "") {
    // The release chooses the defaults for options the caller left out.
    const forwarded = args.map((arg, index) =>
      index === folderToken.index ? resolve(folder) : arg,
    );
    return generateAtRelease(ROOT, revision, forwarded);
  }
  await makeClientRepo(folder, client);
  console.log(NEXT(resolve(folder)));
  return 0;
}

if (import.meta.main) {
  process.exitCode = await main(process.argv.slice(2));
}
