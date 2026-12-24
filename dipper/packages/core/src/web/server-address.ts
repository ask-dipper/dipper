// Where the stack's own web server listens, written to its data folder as it starts, so the CLI on
// the same machine sends commands and opens pages there, whichever port the server took
// (concept/commands.md). A file whose process is gone is left from a server that crashed.
import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import Type, { type Static } from "typebox";
import { Value } from "typebox/value";
import { ifMissing } from "../repo/files.ts";

const FILE = "web-server.json";

const ServerAddress = Type.Object({
  url: Type.String(),
  /** The client repo it serves, so a data folder two stacks share can't mix them up. */
  repo: Type.String(),
  pid: Type.Integer({ minimum: 1 }),
});

/** The stack a web server serves: its client repo and its data folder. */
interface Stack {
  readonly repoDir: string;
  readonly dataDir?: string | undefined;
}

async function readFileOf(dataDir: string): Promise<Static<typeof ServerAddress> | undefined> {
  const text = await readFile(join(dataDir, FILE), "utf8").catch(ifMissing(undefined));
  if (text === undefined) {
    return undefined;
  }
  try {
    const parsed: unknown = JSON.parse(text);
    return Value.Check(ServerAddress, parsed) ? parsed : undefined;
  } catch (error) {
    if (error instanceof SyntaxError) {
      return undefined;
    }
    throw error;
  }
}

/** Whether a process with this number runs. One owned by someone else refuses the signal. */
function runs(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error instanceof Error && "code" in error && error.code === "EPERM";
  }
}

/** Writes this process's address, and returns what takes it away again. */
export async function writeServerAddress(
  { repoDir, dataDir }: Stack,
  url: string,
): Promise<() => Promise<void>> {
  if (dataDir === undefined) {
    return async () => Promise.resolve();
  }
  await mkdir(dataDir, { recursive: true });
  const written: Static<typeof ServerAddress> = { url, repo: resolve(repoDir), pid: process.pid };
  // Renamed into place, so the CLI never reads half a file.
  const draft = join(dataDir, `${FILE}.${randomUUID()}`);
  await writeFile(draft, JSON.stringify(written), { mode: 0o600 });
  await rename(draft, join(dataDir, FILE));
  return async () => {
    // Acme's worktrees share a data folder, so another server may have written its own since.
    if ((await readFileOf(dataDir))?.pid === process.pid) {
      await rm(join(dataDir, FILE), { force: true });
    }
  };
}

/** The address of the stack's web server, when one runs on this machine. */
export async function readServerAddress({ repoDir, dataDir }: Stack): Promise<string | undefined> {
  const found = dataDir === undefined ? undefined : await readFileOf(dataDir);
  return found !== undefined && found.repo === resolve(repoDir) && runs(found.pid)
    ? found.url
    : undefined;
}
