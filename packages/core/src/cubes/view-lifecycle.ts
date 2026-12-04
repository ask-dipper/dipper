import { DIPPER_GROUP } from "../access/access.ts";
import type { Context } from "../command.ts";
import { loadMeta, loadQuery, membersOf, type CubeConnection } from "../cube/client.ts";
import { modelGroups, requestFor } from "../cube/request.ts";
import { CommandError } from "../errors.ts";
import { withCubeDraft } from "../model/cube-draft.ts";
import { readModel } from "../model/model.ts";
import { usesOfCube } from "../metrics/uses.ts";
import { EVERYONE } from "../model/policy.ts";
import { changeRepoFile } from "../repo/change.ts";
import { editableView, type ViewPlan } from "./view-plan.ts";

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

async function removalOf(context: Context, name: string) {
  const own = await editableView(context.repoDir, name);
  if (own === undefined) {
    throw new CommandError("not_found", `There is no managed Cube view named ${name}.`);
  }
  const uses = await usesOfCube(context, await readModel(context.repoDir), name);
  if (uses.length > 0) {
    throw new CommandError(
      "conflict",
      `The view ${name} is used by ${uses.join(", ")}. Remove those uses before removing the view.`,
    );
  }
  if ((await context.draftStores?.["cube.view"]?.get(name))?.draft !== undefined) {
    throw new CommandError(
      "conflict",
      `The view ${name} has an open draft. Publish or discard it first.`,
    );
  }
  return own;
}

/** Check the model without the view before removing its file. Never remove a view in use. */
export async function removeView(
  context: Context,
  name: string,
): Promise<{ name: string; file: string }> {
  const { file, text } = await removalOf(context, name);
  const groups = await modelGroups(context.repoDir);
  await withCubeDraft(context, { file, text: "views: []\n" }, async (cube) => {
    const meta = await loadMeta(cube, groups, context.signal);
    if (meta.cubes.some((each) => each.name === name)) {
      throw new CommandError(
        "conflict",
        `Cube still shows the view ${name} with its file removed. Nothing was removed.`,
      );
    }
  });
  return changeRepoFile(context, file, async () => {
    const again = await removalOf(context, name);
    if (again.text !== text) {
      throw new CommandError(
        "conflict",
        `The view ${name} changed while Cube was checking it. Try again.`,
      );
    }
    return {
      text: undefined,
      message: `Remove Cube view "${again.view.title ?? name}"`,
      result: { name, file },
    };
  });
}
