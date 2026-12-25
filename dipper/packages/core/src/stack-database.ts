// The persistent stack gives every Postgres volume its own random password. Keep it in a
// private file outside every client checkout and Cube mount. Only its path goes through Compose.
import { randomBytes } from "node:crypto";
import { closeSync, constants, fstatSync, openSync, readFileSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { privateDirectory } from "./private-files.ts";

function password(file: string): string {
  try {
    const fd = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    try {
      const info = fstatSync(fd);
      if (
        !info.isFile() ||
        info.nlink !== 1 ||
        (info.mode & 0o7777) !== 0o600 ||
        info.size !== 65
      ) {
        throw new Error("Invalid password file.");
      }
      const text = readFileSync(fd, "utf8");
      if (!/^[0-9a-f]{64}\n$/u.test(text)) {
        throw new Error("Invalid password format.");
      }
      return text.trim();
    } finally {
      closeSync(fd);
    }
  } catch {
    throw new Error(
      "Check the private Postgres password file and run pnpm stack before starting Dipper.",
    );
  }
}

/** Only stack startup creates this file. Refuse to replace a damaged or unsafe one. */
async function prepareStackPassword(file: string): Promise<void> {
  await privateDirectory(dirname(file));
  try {
    await writeFile(file, `${randomBytes(32).toString("hex")}\n`, { flag: "wx", mode: 0o600 });
  } catch (error) {
    if (!(error instanceof Error && "code" in error && error.code === "EEXIST")) {
      throw error;
    }
  }
  password(file);
}

/** The managed password belongs only to this stack's loopback connection, without URL options. */
export function databaseConnection(url: string, file: string | undefined): string {
  if (file === undefined || file === "") {
    return url;
  }
  if (!/^postgres:\/\/dipper@127\.0\.0\.1:[0-9]{4,5}\/dipper$/u.test(url)) {
    throw new Error("The stack's password file requires a local Dipper Postgres address.");
  }
  const connection = new URL(url);
  connection.password = password(file);
  return connection.href;
}

// A direct invocation by stack/up.sh provisions the file. Reading config never creates one. No
// top-level await: every read worker loads this module, and Node can abort the whole server when a
// worker ends while it loads what imports one (packages/server/src/read-worker.test.ts).
if (import.meta.main) {
  const file = process.argv[2];
  if (file === undefined || file === "") {
    throw new Error("Pass the stack's private Postgres password file path.");
  }
  void prepareStackPassword(file);
}
