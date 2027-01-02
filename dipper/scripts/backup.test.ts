// stack/backup.sh with a made-up Docker: what the copy holds, that it is private, and where it
// refuses to go.
import { execFile } from "node:child_process";
import { chmod, mkdir, mkdtemp, readdir, readFile, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { promisify } from "node:util";
import { beforeEach, describe, expect, it } from "bun:test";
import { rejectionOf } from "./test/rejection.ts";

const run = promisify(execFile);
const ROOT = resolve(import.meta.dirname, "..");

let home: string;
let data: string;

const DOCKER = `#!/usr/bin/env bash
case "$*" in
  *pg_dump*) printf 'made-up dump' ;;
  *pg_restore*) cat >/dev/null ;;
  *) exit 9 ;;
esac
`;

/** Runs the script as stack/client.sh would, for a stack whose files are all in a temporary home. */
async function backup(
  args: readonly string[],
  settings: Record<string, string> = {},
  input = "",
): Promise<void> {
  const started = run("bash", ["stack/backup.sh", ...args], {
    cwd: ROOT,
    env: {
      PATH: `${join(home, "bin")}:/usr/bin:/bin:${resolve(process.execPath, "..")}:${NODE}`,
      HOME: home,
      COMPOSE_PROJECT_NAME: "dipper-juno",
      DIPPER_DATA_DIR: data,
      DIPPER_AUTH_DATABASE_PASSWORD_FILE: join(home, "password"),
      ...settings,
    },
  });
  started.child.stdin?.end(input);
  await started;
}

const NODE = (await run("sh", ["-c", "dirname $(command -v node)"])).stdout.trim();

beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), "dipper-backup-"));
  data = join(home, "clients", "juno");
  await mkdir(join(data, "agent"), { recursive: true });
  await mkdir(join(home, "bin"));
  await writeFile(join(home, "bin", "docker"), DOCKER);
  await chmod(join(home, "bin", "docker"), 0o755);
  await writeFile(join(data, "note.txt"), "a draft");
  const chats = new DatabaseSync(join(data, "agent", "pi.sqlite"));
  chats.exec(
    "pragma journal_mode = wal; create table chat (id text); insert into chat values ('one')",
  );
  chats.close();
});

describe("dipper host backup", () => {
  it("copies the database and the data folder privately, with how to restore them", async () => {
    await backup([]);
    const kept = join(home, ".dipper", "backups", "dipper-juno");
    const [time = ""] = await readdir(kept);
    const made = join(kept, time);
    expect((await readdir(made)).toSorted()).toEqual([
      "RESTORE.md",
      "data.tar.gz",
      "database.dump",
    ]);
    expect((await stat(made)).mode & 0o077).toBe(0);
    expect((await stat(join(made, "database.dump"))).mode & 0o077).toBe(0);
    expect(await readFile(join(made, "database.dump"), "utf8")).toBe("made-up dump");
    const steps = await readFile(join(made, "RESTORE.md"), "utf8");
    // A newer release's tables would block restoring over the database, so it is set aside, and
    // Cube restarts only once the data folder it mounts is back.
    const order = ["tar -xpzf", "dipper host stack", "ALTER DATABASE dipper RENAME", "pg_restore"];
    const places = order.map((step) => steps.indexOf(step));
    expect(places).not.toContain(-1);
    expect(places).toEqual(places.toSorted((a, b) => a - b));

    const restored = join(home, "restored");
    await mkdir(restored);
    await run("tar", ["-xzf", join(made, "data.tar.gz"), "-C", restored]);
    expect(await readFile(join(restored, "note.txt"), "utf8")).toBe("a draft");
    const chats = new DatabaseSync(join(restored, "agent", "pi.sqlite"));
    expect(chats.prepare("select id from chat").all()).toMatchObject([{ id: "one" }]);
    chats.close();
  });

  it("takes the database from its input, for an account without Docker", async () => {
    await writeFile(join(home, "bin", "docker"), "#!/bin/sh\nexit 9\n");
    const to = join(home, "kept");
    await backup(["--to", to, "--database", "-"], {}, "PGDMP made-up");
    const [time = ""] = await readdir(to);
    expect(await readFile(join(to, time, "database.dump"), "utf8")).toBe("PGDMP made-up");
    const empty = join(home, "empty");
    const refused = await rejectionOf(backup(["--to", empty, "--database", "-"]));
    expect(String(refused)).toContain("isn't a pg_dump archive");
    expect(await readdir(empty)).toEqual([]);
  });

  it("refuses a folder in a git repo", async () => {
    const repo = join(home, "repo");
    await run("git", ["init", "--quiet", repo]);
    const refused = await rejectionOf(backup(["--to", join(repo, "copies")]));
    expect(refused.message).toContain("is inside a git repo");
    expect(await readdir(repo)).toEqual([".git"]);
  });

  it("refuses a database another host runs, and leaves nothing when a copy fails", async () => {
    const elsewhere = await rejectionOf(backup([], { DIPPER_AUTH_DATABASE_PASSWORD_FILE: "" }));
    expect(elsewhere.message).toContain("Back it up where it is hosted");
    await writeFile(join(home, "bin", "docker"), "#!/usr/bin/env bash\nexit 1\n");
    const failed = await rejectionOf(backup([]));
    expect(failed.message).toContain("Is the stack running?");
    expect(await readdir(join(home, ".dipper", "backups", "dipper-juno"))).toEqual([]);
  });

  it("leaves nothing when it is stopped halfway, as systemd stops one that takes too long", async () => {
    // The data folder is being copied when the signal comes.
    const tar = `#!/usr/bin/env bash
case "$1" in
  --version) echo "tar (GNU tar) 1.35" ;;
  *) kill -TERM "$PPID" ;;
esac
`;
    await writeFile(join(home, "bin", "tar"), tar, { mode: 0o755 });
    const stopped = await rejectionOf(backup([]));
    expect(stopped.message).toContain("No backup was made.");
    expect(await readdir(join(home, ".dipper", "backups", "dipper-juno"))).toEqual([]);
  });
});
