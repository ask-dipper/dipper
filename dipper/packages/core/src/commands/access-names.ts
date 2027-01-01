// Groups named outside the client repo: who may use a connection, and who a personal skill is shared
// with. They can't change in the commit that changes access.yaml, so each
// step here leaves, if the next one fails, at most a name nobody holds. Creating a group clears its
// name first, so that name never gives a later group anything (concept/access.md#renaming-and-removing-a-group).
import type { Context } from "../command.ts";
import { CommandError } from "../errors.ts";
import { listed } from "../listed.ts";
import { regroupPersonal } from "../skills/personal.ts";
import { sharedConnections } from "./access-leavers.ts";
import type { Move } from "./access-change.ts";

/** The names in place of the old one, or undefined when the list doesn't have it. */
function swapped(
  names: readonly string[],
  from: string,
  to: readonly string[],
): string[] | undefined {
  return names.includes(from)
    ? [...new Set(names.flatMap((name) => (name === from ? to : [name])))]
    : undefined;
}

async function regroupConnections(
  context: Context,
  from: string,
  to: readonly string[],
): Promise<void> {
  const connections = await sharedConnections(context, "Changing the groups a connection names");
  for (const { id, users } of (await connections?.list())?.connections ?? []) {
    const groups = swapped(users?.groups ?? [], from, to);
    if (users !== undefined && groups !== undefined) {
      await connections?.share(id, { people: users.people, groups });
    }
  }
}

/** Puts these names in place of the old one wherever it is kept. Doing it again changes nothing. */
async function regroup(context: Context, from: string, to: readonly string[]): Promise<void> {
  await regroupConnections(context, from, to);
  regroupPersonal(context, (groups) => swapped(groups, from, to));
}

/** Before the names are given to new groups or scopes. Throws, so none is, when one might remain. */
export async function freeNames(context: Context, names: ReadonlySet<string>): Promise<void> {
  try {
    for (const name of names) {
      await regroup(context, name, []);
    }
  } catch (error) {
    if (error instanceof CommandError && error.code === "not_set_up") {
      throw error;
    }
    throw new CommandError(
      "upstream",
      `Dipper couldn't make sure ${listed([...names])} starts without what an earlier group of that name could see, so access.yaml didn't change. Try again shortly.`,
      { cause: error },
    );
  }
}

/**
 * Before access.yaml changes. A rename has both names for now, so its members keep what they had
 * whether or not the commit or the step after it fails: nobody holds the new name yet.
 */
export async function readyMove(context: Context, { name, to }: Move): Promise<void> {
  if (to === undefined) {
    return;
  }
  await freeNames(context, new Set([to]));
  try {
    await regroup(context, name, [name, to]);
  } catch (error) {
    if (error instanceof CommandError) {
      throw error;
    }
    throw new CommandError(
      "upstream",
      `Dipper couldn't rename ${name} in every connection and personal skill that names it, so access.yaml didn't change. Try again shortly.`,
      { cause: error },
    );
  }
}

/** After the commit. Never throws: the change stands, and this says what is left. */
export async function finishMove(
  context: Context,
  { name, to }: Move,
): Promise<string | undefined> {
  try {
    await regroup(context, name, to === undefined ? [] : [to]);
    return undefined;
  } catch {
    return `Dipper couldn't take ${name} out of every connection and personal skill that names it. Nobody is in ${name} now, so it gives nobody anything. Adding a group of that name through Dipper clears it first, but adding one by hand in Git gives it back.`;
  }
}
