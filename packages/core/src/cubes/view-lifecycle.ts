import Type from "typebox";
import { DIPPER_GROUP } from "../access/access.ts";
import type { Context } from "../command.ts";
import { loadMeta, loadQuery, membersOf, type CubeConnection } from "../cube/client.ts";
import { modelGroups } from "../cube/request.ts";
import { requestFor } from "../query/request.ts";
import { CommandError } from "../errors.ts";
import { withCubeDraft } from "../model/cube-draft.ts";
import { readModel } from "../model/model.ts";
import { usesOfCube } from "../model-uses.ts";
import { EVERYONE } from "../model/policy.ts";
import { writeChecked } from "../model/publish.ts";
import { checkYaml } from "../parse.ts";
import { viewFileOf } from "./view-edit-plan.ts";
import type { ViewPlan } from "./view-plan.ts";

async function visibleIn(
  cube: CubeConnection,
  group: string,
  signal?: AbortSignal,
): Promise<Set<string>> {
  // Everyone is also in each named group. The internal group isn't a signed-in person.
  const groups = group === EVERYONE || group === DIPPER_GROUP ? [group] : [EVERYONE, group];
  const meta = await loadMeta(cube, groups, signal);
  return new Set(
    meta.cubes.flatMap(({ measures, dimensions, segments }) =>
      [...measures, ...dimensions, ...(segments ?? [])].map(({ name }) => name),
    ),
  );
}

function checkAudience(visible: ReadonlySet<string>, plan: ViewPlan, group: string): void {
  const allowed =
    plan.groups.includes(group) || (plan.groups.includes(EVERYONE) && group !== DIPPER_GROUP);
  const fields = [...visible].filter((name) => name.startsWith(`${plan.name}.`));
  if (!allowed) {
    if (fields.length > 0) {
      throw new CommandError(
        "conflict",
        `Cube unexpectedly shows the view ${plan.name} to ${group}.`,
      );
    }
    return;
  }
  const expected = membersOf(plan.query);
  if (fields.length !== expected.length || expected.some((field) => !visible.has(field))) {
    throw new CommandError(
      "conflict",
      `Cube does not show the selected fields of ${plan.name} to ${group}. Check the view and its source cubes.`,
    );
  }
  const missing = plan.paths
    .flatMap(({ path, fields: selected }) =>
      selected.map(({ name }) => `${path.split(".").at(-1) ?? path}.${name}`),
    )
    .filter((field) => !visible.has(field));
  if (missing.length > 0) {
    throw new CommandError(
      "conflict",
      `Cube doesn't show the source fields ${missing.join(", ")} to ${group}.`,
    );
  }
}

/** Compile from a private draft, check audiences separately, and run all selected fields. */
export async function checkView(context: Context, plan: ViewPlan): Promise<void> {
  const groups = await modelGroups(context.repoDir);
  return withCubeDraft(context, plan, async (cube) => {
    const members = await Promise.all(
      groups.map(async (group) => visibleIn(cube, group, context.signal)),
    );
    groups.forEach((group, index) => {
      checkAudience(members[index] ?? new Set(), plan, group);
    });
    const [first = EVERYONE] = plan.groups;
    const request = requestFor(context, plan.query);
    await loadQuery(cube, { ...request, groups: [...new Set([EVERYONE, first])] });
  });
}

/** A file that holds one view and nothing else, which removing the view removes. */
const Alone = Type.Object(
  { views: Type.Tuple([Type.Record(Type.String(), Type.Unknown())]) },
  { additionalProperties: false },
);

async function removalOf(context: Context, name: string) {
  const own = await viewFileOf(context.repoDir, name);
  if ("problems" in checkYaml(Alone, own.text)) {
    throw new CommandError(
      "conflict",
      `${own.file} holds more than the view ${name}, so removing the view can't remove the file. Take the view out of the file with cube.view.edit.`,
    );
  }
  const uses = await usesOfCube(context, await readModel(context.repoDir), name);
  if (uses.length > 0) {
    throw new CommandError(
      "conflict",
      `The view ${name} is used by ${uses.join(", ")}. Remove those uses before removing the view.`,
    );
  }
  for (const kind of ["cube.view", "cube.view.edit"] as const) {
    if ((await context.draftStores?.[kind]?.get(name))?.draft !== undefined) {
      throw new CommandError(
        "conflict",
        `The view ${name} has an open draft. Publish or discard it first.`,
      );
    }
  }
  const title = typeof own.view["title"] === "string" ? own.view["title"] : name;
  return { file: own.file, text: own.text, title };
}

/** Check the model without the view before removing its file. Never remove a view in use. */
export async function removeView(
  context: Context,
  name: string,
): Promise<{ name: string; file: string }> {
  return writeChecked(context, {
    done: "removed",
    plan: async () => {
      const own = await removalOf(context, name);
      return { ...own, checkedInputs: own.text, text: undefined, draftText: "views: []\n" };
    },
    check: () => async (cube) => {
      const groups = await modelGroups(context.repoDir);
      const meta = await loadMeta(cube, groups, context.signal);
      if (meta.cubes.some((each) => each.name === name)) {
        throw new CommandError(
          "conflict",
          `Cube still shows the view ${name} with its file removed. Nothing was removed.`,
        );
      }
    },
    conflict: () => `The view ${name} changed while Cube was checking it. Try again.`,
    commit: ({ title, file }) => ({
      message: `Remove Cube view "${title}"`,
      result: { name, file },
    }),
  });
}
