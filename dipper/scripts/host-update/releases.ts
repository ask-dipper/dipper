// Which stable releases a client would move to, and which of them ask for a step first. Each release's
// tag holds its notes, which open with what the upgrade takes (docs/release-policy.md), so nothing
// here judges a changelog again.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { byVersion } from "../../packages/core/src/toolkit/releases.ts";

/** Runs git in Dipper's checkout and gives what it prints. Throws when it fails. */
export type Git = (...args: readonly string[]) => string;

interface Part {
  readonly name: string;
  /** The file in the client's repo that pins it, and the setting there. */
  readonly file: string;
  readonly setting: string;
  /** What its release tags start with. */
  readonly tag: string;
  readonly nightly: string;
}

const PARTS: readonly Part[] = [
  {
    name: "Dipper",
    file: "dipper.env",
    setting: "DIPPER_VERSION",
    tag: "v",
    nightly: "nightly",
  },
  {
    name: "Dipper Connectors",
    file: "toolkit.env",
    setting: "TOOLKIT_VERSION",
    tag: "connectors-v",
    nightly: "connectors-nightly",
  },
];

export interface Move {
  readonly part: Part;
  readonly from: string;
  readonly to: string;
  /** The releases on the way that a person has to read first. */
  readonly steps: readonly string[];
}

const pin = ({ setting }: Part): RegExp => new RegExp(`^${setting}=(\\S+)[ \\t]*$`, "mu");

/** The file's text with the part pinned at this version. */
export const pinnedAt = (text: string, part: Part, version: string): string =>
  text.replace(pin(part), `${part.setting}=${version}`);

function releasesOf(git: Git, { tag }: Part): readonly string[] {
  return git("tag", "--list", `${tag}*`)
    .split("\n")
    .map((name) => name.slice(tag.length))
    .filter((version) => /^\d+\.\d+\.\d+$/u.test(version))
    .sort(byVersion);
}

/** Only notes that say a restart is enough let a release in without a person. */
const restartOnly = (git: Git, tag: string): boolean =>
  git("for-each-ref", "--format=%(contents)", `refs/tags/${tag}`).includes(
    "**Upgrade: restart only.**",
  );

const contains = (git: Git, tag: string, older: string): boolean => {
  try {
    git("merge-base", "--is-ancestor", `refs/tags/${older}^{commit}`, `refs/tags/${tag}^{commit}`);
    return true;
  } catch {
    return false;
  }
};

/** Where a part would move, or undefined when it is on the latest release or past it. */
function moveOf(git: Git, part: Part, from: string): Move | undefined {
  const releases = releasesOf(git, part);
  const to = releases.at(-1);
  if (to === undefined) {
    return undefined;
  }
  const tag = (version: string): string => `${part.tag}${version}`;
  if (from === "nightly") {
    // A nightly holds changes no release has yet. Once one has them all, the client can move to it,
    // and a person reads that one, since the nightly's own entries can't be told from the rest.
    return contains(git, tag(to), part.nightly) ? { part, from, to, steps: [to] } : undefined;
  }
  const newer = releases.filter((version) => byVersion(version, from) > 0);
  const steps = newer.filter((version) => !restartOnly(git, tag(version)));
  return newer.length === 0 ? undefined : { part, from, to, steps };
}

/** Every part of this client that a newer release is out for. */
export function movesOf(git: Git, dir: string): readonly Move[] {
  return PARTS.flatMap((part) => {
    const path = join(dir, part.file);
    const from = existsSync(path) ? pin(part).exec(readFileSync(path, "utf8"))?.[1] : undefined;
    const move = from === undefined ? undefined : moveOf(git, part, from);
    return move === undefined ? [] : [move];
  });
}

/** The moves a person hasn't said they read: each needs its own newest version named. */
export const unread = (moves: readonly Move[], reviewed: readonly string[]): readonly Move[] =>
  moves.filter(({ steps, to }) => steps.length > 0 && !reviewed.includes(to));
