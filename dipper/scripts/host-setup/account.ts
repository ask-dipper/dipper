// Runs programs as the client's own account. It has no Docker access of its own, so a step that
// needs its group gets it for that one program.
import { placesOf } from "./layout.ts";
import type { Machine, RunOptions } from "./machine.ts";

const PATH = "/usr/local/bin:/usr/bin:/bin";

export interface Account {
  readonly uid: number;
  /**
   * Runs a Bash line in a folder. Its words after the line arrive as $1, $2 and so on. `group` is
   * one the account isn't in, for this line alone.
   */
  readonly run: (
    cwd: string,
    line: string,
    words?: readonly string[],
    options?: RunOptions & { readonly group?: string },
  ) => Promise<string>;
  /** Reads or writes a file as the account, so no link in its folders reaches a file of root's. */
  readonly read: (path: string) => Promise<string>;
  readonly write: (path: string, text: string, mode: number) => Promise<void>;
}

export function accountOf(machine: Machine, client: string, uid: number): Account {
  const settings = [
    `HOME=${placesOf(client).home}`,
    `XDG_RUNTIME_DIR=/run/user/${String(uid)}`,
    `PATH=${PATH}`,
  ];
  const account: Account = {
    uid,
    read: async (path) => account.run("/", 'cat -- "$1"', [path]),
    write: async (path, text, mode) => {
      const line = 'cat >"$1.new" && chmod "$2" "$1.new" && mv -T "$1.new" "$1"';
      await account.run("/", `umask 077; ${line}`, [path, mode.toString(8)], { input: text });
    },
    run: async (cwd, line, words = [], { group, ...options } = {}) => {
      const bash = ["/bin/bash", "-euo", "pipefail", "-c", line, "setup", ...words];
      if (group === undefined) {
        const env = ["env", "-i", `--chdir=${cwd}`, ...settings];
        return machine.run("runuser", ["-u", client, "--", ...env, ...bash], options);
      }
      const how = ["--quiet", "--wait", "--pipe", "--collect", `--uid=${client}`];
      const properties = [`SupplementaryGroups=${group}`, "UMask=0022", `WorkingDirectory=${cwd}`];
      return machine.run(
        "systemd-run",
        [
          ...how,
          ...properties.flatMap((each) => ["-p", each]),
          ...settings.flatMap((each) => ["-E", each]),
          ...bash,
        ],
        options,
      );
    },
  };
  return account;
}
