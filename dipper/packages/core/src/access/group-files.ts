// The client repo's files that can name a group, each with its kind: access.yaml, every app and
// hub, events.yaml, rules.yaml, every skill, and every YAML file of the Cube model, cubes and views alike.
import { readdir } from "node:fs/promises";
import { join } from "node:path";
import { repoText } from "../repo/files.ts";
import { ifMissing } from "../errors.ts";
import type { GroupFileKind } from "./group-names.ts";

/** A file that can name a group, with its path in the client repo and its text. */
export interface GroupFile {
  readonly file: string;
  readonly kind: GroupFileKind;
  readonly text: string;
}

const listed = async (dir: string): Promise<string[]> =>
  readdir(dir, { recursive: true }).catch(ifMissing<string[]>([]));

/** Every path that can name a group, by kind, in a fixed order. */
async function pathsIn(repoDir: string): Promise<[string, GroupFileKind][]> {
  const [apps, hubs, skills, model] = await Promise.all(
    ["apps", "hubs", "skills", "model"].map(async (dir) =>
      (await listed(join(repoDir, dir))).sort(),
    ),
  );
  return [
    ["access.yaml", "access"],
    ...(apps ?? [])
      .filter((name) => /^[^/]+\/app\.yaml$/.test(name))
      .map((name): [string, GroupFileKind] => [`apps/${name}`, "app"]),
    ...(hubs ?? [])
      .filter((name) => /^[^/]+\.yaml$/.test(name))
      .map((name): [string, GroupFileKind] => [`hubs/${name}`, "hub"]),
    ["events.yaml", "events"],
    ["rules.yaml", "rules"],
    ...(skills ?? [])
      .filter((name) => /^[^/]+\/SKILL\.md$/.test(name))
      .map((name): [string, GroupFileKind] => [`skills/${name}`, "skill"]),
    ...(model ?? [])
      .filter((name) => /\.ya?ml$/.test(name))
      .map((name): [string, GroupFileKind] => [`model/${name}`, "model"]),
  ];
}

/** Every file in the client repo that can name a group, with its text. Missing ones are left out. */
export async function groupFiles(repoDir: string): Promise<GroupFile[]> {
  const read = await Promise.all(
    (await pathsIn(repoDir)).map(async ([file, kind]) => {
      const text = await repoText(repoDir, file);
      return text === undefined ? [] : [{ file, kind, text }];
    }),
  );
  return read.flat();
}
