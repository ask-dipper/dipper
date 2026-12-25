// Runs programs as the client's own account. It has no Docker access of its own, so a step that
// needs Docker gets it for that one program.
import { placesOf } from "./layout.ts";
import type { Machine, RunOptions } from "./machine.ts";

const PATH = "/usr/local/bin:/usr/bin:/bin";

export interface Account {
  readonly uid: number;
  /** Runs a Bash line in a folder. Its words after the line arrive as $1, $2 and so on. */
  readonly run: (
    cwd: string,
    line: string,
    words?: readonly string[],
    options?: RunOptions & { readonly docker?: true },
  ) => Promise<string>;
}

export function accountOf(machine: Machine, client: string, uid: number): Account {
  const settings = [
    `HOME=${placesOf(client).home}`,
    `XDG_RUNTIME_DIR=/run/user/${String(uid)}`,
    `PATH=${PATH}`,
  ];
  return {
    uid,
    run: async (cwd, line, words = [], { docker, ...options } = {}) => {
      const bash = ["/bin/bash", "-euo", "pipefail", "-c", line, "setup", ...words];
      if (docker !== true) {
        const env = ["env", "-i", `--chdir=${cwd}`, ...settings];
        return machine.run("runuser", ["-u", client, "--", ...env, ...bash], options);
      }
      const how = ["--quiet", "--wait", "--pipe", "--collect", `--uid=${client}`];
      const properties = ["SupplementaryGroups=docker", "UMask=0022", `WorkingDirectory=${cwd}`];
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
}
