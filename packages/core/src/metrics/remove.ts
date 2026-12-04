// Removing a metric, a segment, or a dimension (concept/metrics.md#changing-or-removing-one):
// the cube file loses the member, Cube runs the cube without it first, and the change is
// committed as the person.
import type { Context } from "../command.ts";
import type { CubeQuery } from "../cube/schema.ts";
import { CommandError } from "../errors.ts";
import { removable, type Named } from "./change.ts";
import { findCube, readModel, runnableMemberOf } from "../model/model.ts";
import { writeChecked } from "../model/publish.ts";
import { withoutMember } from "./visibility.ts";
import { dropMember } from "../model/write.ts";

/** A removal worked out and not yet made. */
interface Removal {
  readonly name: string;
  readonly title: string;
  readonly file: string;
  /** The cube file's text without the member. */
  readonly text: string;
  /** A query of something the cube still has, for Cube to run, when it has anything. */
  readonly check: CubeQuery | undefined;
}

async function planRemoval(
  context: Context,
  name: string,
  kind: Omit<Named, "short">,
): Promise<Removal> {
  const [cubeName = "", short = ""] = name.split(".");
  const model = await readModel(context.repoDir);
  const home = findCube(model, cubeName);
  const member = await removable(context, model, home, { ...kind, short });
  if (member === undefined) {
    throw new CommandError("not_found", `There is no ${kind.noun} ${name}.`);
  }
  const after = withoutMember(home.cube, kind.list, short);
  const changed = JSON.stringify(after.access_policy) !== JSON.stringify(home.cube.access_policy);
  const text = dropMember(
    home.text,
    { place: { cube: cubeName, list: kind.list }, name: short },
    changed ? after.access_policy : undefined,
  );
  const check = runnableMemberOf(after);
  return { name, title: member.title ?? short, file: home.file, text, check };
}

/** What a removal tells whoever made it. */
export interface Removed {
  readonly name: string;
  readonly title: string;
  readonly file: string;
}

/**
 * Takes a metric, a segment, or a dimension out of its cube and commits the change as the
 * person. Cube runs the cube without it first, from a draft the live model never holds, so a
 * model Cube can't read is never written.
 */
export async function removeMember(
  context: Context,
  name: string,
  kind: Omit<Named, "short">,
): Promise<Removed> {
  return writeChecked(context, {
    done: "removed",
    plan: async () => planRemoval(context, name, kind),
    check: ({ check: query }) =>
      query && { what: `${name.split(".")[0] ?? ""} without ${name}`, query },
    commit: ({ title, file }) => ({
      message: `Remove ${kind.noun} "${title}"`,
      result: { name, title, file },
    }),
  });
}
