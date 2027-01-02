// Moves a client to the latest stable releases, and back when they don't come up.
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DIPPER, git as gitIn } from "../../packages/core/src/repo/git.ts";
import { Failure, type Machine } from "../host-setup/machine.ts";
import { connectorsIn } from "../host-setup/setup.ts";
import { pinnedAt, type Move } from "./releases.ts";

/** What restart.sh exits with when loads still run and it has stopped nothing. */
const LOADS_RUN = 75;
/** How long a restart waits for running loads to finish. */
const WAIT_MINUTES = "120";

interface Where {
  readonly machine: Machine;
  /** The client's repo. */
  readonly dir: string;
  /** The checkout of Dipper this runs from. */
  readonly checkout: string;
}

const AUTHOR = ["-c", `user.name=${DIPPER.name}`, "-c", `user.email=${DIPPER.email}`];

/** Runs a Bash line in a folder, shown as it goes. Its words arrive as $1, $2 and so on. */
const shown = async (machine: Machine, cwd: string, line: string, ...words: readonly string[]) =>
  machine.run(
    "bash",
    ["-euo", "pipefail", "-c", `cd "$1"; shift; ${line}`, "update", cwd, ...words],
    {
      show: true,
    },
  );

/**
 * A client set up by `host setup` has a checkout of its own, at no branch, whose scripts move with
 * it. Anyone else's checkout stays where it is.
 */
async function moveCheckout({ machine, checkout }: Where, tag: string): Promise<void> {
  const line = `if git symbolic-ref --quiet HEAD >/dev/null || git merge-base --is-ancestor "$1" HEAD; then exit 0; fi
git checkout --quiet --detach "$1"; cd dipper; pnpm install --frozen-lockfile`;
  await shown(machine, checkout, line, tag);
}

/** Builds and checks what the new versions need while the client still runs the old ones. */
async function prepare(where: Where, moves: readonly Move[]): Promise<void> {
  const { machine, dir, checkout } = where;
  for (const { part, to } of moves) {
    const tag = `${part.tag}${to}`;
    if (part.file === "dipper.env") {
      await moveCheckout(where, tag);
    } else {
      const build = 'umask 022; ./scripts/platform local release "$1"';
      await shown(machine, connectorsIn(checkout), build, tag);
      await shown(machine, dir, 'TOOLKIT_VERSION="$1" ./check', to);
    }
  }
}

/**
 * Pins each part at one end of its move and commits those files alone, whatever else people change
 * in the repo meanwhile. The files stay as they were when git refuses the commit.
 */
async function commitPins(
  dir: string,
  moves: readonly Move[],
  { end, verb }: { readonly end: "from" | "to"; readonly verb: string },
): Promise<void> {
  const pins = moves.map((move) => {
    const path = join(dir, move.part.file);
    return { ...move, path, text: readFileSync(path, "utf8") };
  });
  for (const { part, path, text, [end]: version } of pins) {
    writeFileSync(path, pinnedAt(text, part, version));
  }
  const what = pins.map(({ part, [end]: version }) => `${part.name} ${version}`).join(" and ");
  const files = pins.map(({ part }) => part.file);
  const commit = ["commit", "--quiet", "--message", `${verb} ${what}`, "--", ...files];
  try {
    await gitIn(dir, [...AUTHOR, ...commit]);
  } catch (error) {
    for (const { path, text } of pins) {
      writeFileSync(path, text);
    }
    throw error;
  }
}

/** Commits the new pins, unless somebody is editing those files. */
async function movePins(dir: string, moves: readonly Move[]): Promise<void> {
  const files = moves.map(({ part }) => part.file);
  await gitIn(dir, ["diff", "--quiet", "HEAD", "--", ...files]).catch((cause: unknown) => {
    throw new Error(`${files.join(" or ")} has changes nobody committed. Commit or undo them.`, {
      cause,
    });
  });
  await commitPins(dir, moves, { end: "to", verb: "Update to" });
}

const restart = async ({ machine, dir, checkout }: Where): Promise<void> => {
  const line = 'DIPPER_RESTART_WAIT_MINUTES="$2" stack/restart.sh "$1"';
  await shown(machine, `${checkout}/dipper`, line, dir, WAIT_MINUTES);
};

/** Builds the new versions, moves the client to them, and puts the old ones back if they fail. */
export async function update(where: Where, moves: readonly Move[]): Promise<void> {
  const { machine, dir } = where;
  await prepare(where, moves);
  await movePins(dir, moves);
  try {
    await restart(where);
  } catch (error) {
    await commitPins(dir, moves, { end: "from", verb: "Go back to" });
    if (error instanceof Failure && error.code === LOADS_RUN) {
      throw new Error("Loads were still running after two hours, so nothing changed.", {
        cause: error,
      });
    }
    machine.say("\nThe new versions didn't come up. Putting the old ones back.");
    const back = await restart(where).then(
      () => true,
      () => false,
    );
    const now = back
      ? "so the client runs the old ones again."
      : "and neither did the old ones. The client may be down.";
    throw new Error(`The new versions didn't come up, ${now}`, { cause: error });
  }
  // Each version builds its images anew, and nothing else clears what the builds leave.
  await machine
    .run("docker", ["builder", "prune", "--force", "--filter", "until=168h"])
    .catch(() => {
      machine.say("Couldn't clear Docker's old build cache.");
    });
}
