// Shared helpers for single-authority migration between repo files and Postgres (events.yaml, context.md).
import { createHash } from "node:crypto";
import { readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import Type, { type Static, type TSchema } from "typebox";
import { checkedAccess } from "../access/access.ts";
import { readAccessFile } from "../access/file.ts";
import { currentViewer } from "../access/subjects.ts";
import { defineCommand, type Command, type Context } from "../command.ts";
import { CommandError, ifMissing, required } from "../errors.ts";
import type { AuthorityKind, EventStore } from "../events/store.ts";
import { commitFiles, git, headCommit, isGitRoot } from "../repo/git.ts";
import { withWriteLock } from "../repo/lock.ts";
import { strict } from "../strict.ts";
import { signedIn } from "../surface.ts";

const sha256 = (text: string): string => createHash("sha256").update(text).digest("hex");

async function readRepoText(repoDir: string, file: string): Promise<string | undefined> {
  return readFile(join(repoDir, file), "utf8").catch(ifMissing(undefined));
}

async function removeRepoFile(context: Context, file: string, message: string): Promise<boolean> {
  if ((await readRepoText(context.repoDir, file)) === undefined) {
    return false;
  }
  await rm(join(context.repoDir, file));
  if (await isGitRoot(context.repoDir)) {
    await commitFiles(context.repoDir, [file], { message, author: context.person.email });
  }
  return true;
}

async function requireCleanCommit(repoDir: string, file: string): Promise<string | null> {
  const inGit = await isGitRoot(repoDir);
  if (inGit && (await git(repoDir, ["status", "--porcelain"])).trim() !== "") {
    throw new CommandError(
      "conflict",
      `Commit or stash uncommitted changes in the workspace repo before importing ${file}.`,
    );
  }
  return inGit ? ((await headCommit(repoDir)) ?? null) : null;
}

interface MigrationAdmin {
  readonly events: EventStore;
  readonly workspace: string;
  readonly actor: { readonly person: string; readonly email: string };
}

async function migrationAdmin(context: Context, what: string): Promise<MigrationAdmin> {
  if (!signedIn(context.surface)) {
    throw new CommandError(
      "forbidden",
      `Importing or exporting ${what} requires the CLI or a signed-in web session.`,
    );
  }
  const events = required(context.events, "Database is not available. Run stack.migrate first.");
  const { person, principalId } = await currentViewer(context);
  const { workspaceId } = checkedAccess(await readAccessFile(context.repoDir)).file;
  return {
    events,
    workspace: required(workspaceId, `Run subject.initialize before migrating ${what}.`),
    actor: {
      person: required(principalId, `Run subject.initialize before migrating ${what}.`),
      email: person.email.toLowerCase(),
    },
  };
}

async function runContentImport<T, R>(
  context: Context,
  options: {
    readonly kind: AuthorityKind;
    readonly file: string;
    readonly what: string;
    readonly message: string;
    readonly confirm: boolean;
    readonly parse: (text: string | undefined) => Promise<T>;
    readonly persist: (
      admin: MigrationAdmin,
      parsed: T,
      meta: { readonly sourceCommit: string | null; readonly fileHash: string },
    ) => Promise<(fileRemoved: boolean) => R>;
    readonly alreadyResult: (state: {
      readonly alreadyImported: true;
      readonly fileRemoved: boolean;
      readonly preview: boolean;
    }) => R;
    readonly previewResult: (parsed: T) => R;
  },
): Promise<R> {
  const admin = await migrationAdmin(context, options.what);
  return withWriteLock(context.repoDir, async () => {
    const existing = await admin.events.authority(admin.workspace, options.kind);
    const text = await readRepoText(context.repoDir, options.file);
    const fileHash = sha256(text ?? "");
    if (existing !== undefined) {
      if (text !== undefined && existing.fileHash !== fileHash) {
        throw new CommandError(
          "conflict",
          `${options.file} changed after it was imported into the database. Resolve the difference before removing it.`,
        );
      }
      const fileRemoved =
        options.confirm && text !== undefined
          ? await removeRepoFile(context, options.file, options.message)
          : false;
      return options.alreadyResult({
        alreadyImported: true,
        fileRemoved,
        preview: !options.confirm,
      });
    }
    const parsed = await options.parse(text);
    if (!options.confirm) {
      return options.previewResult(parsed);
    }
    const sourceCommit = await requireCleanCommit(context.repoDir, options.file);
    const finish = await options.persist(admin, parsed, { sourceCommit, fileHash });
    const fileRemoved = await removeRepoFile(context, options.file, options.message);
    return finish(fileRemoved);
  });
}

export function defineImportCommand<O extends TSchema, T>(spec: {
  readonly name: string;
  readonly description: string;
  readonly confirmDescription: string;
  readonly output: O;
  readonly kind: AuthorityKind;
  readonly file: string;
  readonly what: string;
  readonly message: string;
  readonly parse: (context: Context, text: string | undefined) => Promise<T>;
  readonly persist: (
    context: Context,
    admin: MigrationAdmin,
    parsed: T,
    meta: { readonly sourceCommit: string | null; readonly fileHash: string },
  ) => Promise<(fileRemoved: boolean) => Static<O>>;
  readonly format: (
    state: {
      readonly alreadyImported: boolean;
      readonly fileRemoved: boolean;
      readonly preview: boolean;
    },
    parsed?: T,
  ) => Static<O>;
}): Command {
  return defineCommand({
    name: spec.name,
    description: spec.description,
    input: Type.Object(
      { confirm: Type.Optional(Type.Boolean({ description: spec.confirmDescription })) },
      strict,
    ),
    output: spec.output,
    effects: "write",
    role: "viewer",
    admin: true,
    mcp: false,
    agent: false,
    webSession: true,
    run: async ({ confirm = false }, context) => ({
      result: await runContentImport(context, {
        kind: spec.kind,
        file: spec.file,
        what: spec.what,
        message: spec.message,
        confirm,
        parse: async (text) => spec.parse(context, text),
        persist: async (admin, parsed, meta) => spec.persist(context, admin, parsed, meta),
        alreadyResult: (state) => spec.format(state),
        previewResult: (parsed) =>
          spec.format({ alreadyImported: false, fileRemoved: false, preview: true }, parsed),
      }),
    }),
  });
}

export function defineExportCommand<O extends TSchema>(spec: {
  readonly name: string;
  readonly description: string;
  readonly confirmDescription: string;
  readonly output: O;
  readonly kind: AuthorityKind;
  readonly file: string;
  readonly message: string;
  readonly what: string;
  readonly build: (
    context: Context,
    admin: MigrationAdmin,
  ) => Promise<{ readonly text: string; readonly result: Static<O> }>;
}): Command {
  return defineCommand({
    name: spec.name,
    description: spec.description,
    input: Type.Object(
      { confirm: Type.Literal(true, { description: spec.confirmDescription }) },
      strict,
    ),
    output: spec.output,
    effects: "write",
    role: "viewer",
    admin: true,
    mcp: false,
    agent: false,
    webSession: true,
    run: async (_input, context) => {
      const admin = await migrationAdmin(context, spec.what);
      return withWriteLock(context.repoDir, async () => {
        const { text, result } = await spec.build(context, admin);
        await writeFile(join(context.repoDir, spec.file), text, "utf8");
        if (await isGitRoot(context.repoDir)) {
          await commitFiles(context.repoDir, [spec.file], {
            message: spec.message,
            author: context.person.email,
          });
        }
        await admin.events.clearAuthority(admin.workspace, spec.kind);
        return { result };
      });
    },
  });
}
