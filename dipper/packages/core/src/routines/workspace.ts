// A routine the workspace owns (concept/routines.md#a-routine-the-workspace-owns). It is the same kind
// of routine, whose owner is the routine itself: access.yaml says what it may see and do, and the
// admins and developers who hold at least that look after it. Handing one over and taking it back
// change only its owner, so everything else about routines holds for it too.
import { manages } from "../access/narrows.ts";
import { findPerson, parseAccess, routineIn, type Access, type Person } from "../access/access.ts";
import { removeRoutineEntry, setRoutine, type RoutineEntry } from "../access/edit.ts";
import { accessLists, managersIn, readAccessFile } from "../access/file.ts";
import { isRoutineKey, personOf, routineIdOf, routineKey } from "../access/person.ts";
import type { Commands, Context } from "../command.ts";
import { APPLY } from "../connections/apply.ts";
import { CommandError } from "../errors.ts";
import { forgetFrom } from "../kernel/runs.ts";
import type { Caller } from "../kernel/types.ts";
import { kept } from "../kept.ts";
import { readMcpServers, type McpServer } from "../mcp/file.ts";
import { mayUseServer } from "../mcp/users.ts";
import { changeRepoFile } from "../model/change-repo.ts";
import { savedRoutineSkill } from "../skills/repo.ts";
import { callerOf, openWork } from "../tasks/open.ts";
import { checkTask } from "./calls.ts";
import { originOf } from "./history.ts";
import {
  callOf,
  type Routine,
  type RoutineAccess,
  type RoutineTransferInput,
  type StoredRoutine,
} from "./schema.ts";
import { nextRoutineRevision, type RoutineHolding, type RoutineStore } from "./store.ts";
import { checkActiveLimit, validateContent, type Keeper } from "./validate.ts";

const ACCESS_FILE = "access.yaml";

type Owned = Pick<StoredRoutine, "owner">;

const currentAccess = async ({ repoDir }: Pick<Context, "repoDir">): Promise<Access> =>
  parseAccess(await readAccessFile(repoDir));

export async function keeperOf(context: Context): Promise<Keeper> {
  const me = personOf(context);
  const access = await currentAccess(context);
  const managed = new Set(
    access.routines.filter((routine) => manages(context.person, routine)).map(({ email }) => email),
  );
  return {
    has: ({ owner }) => owner === me || managed.has(owner),
    workspace: ({ owner, workspace }) => {
      const routine = access.routines.find(({ email }) => email === owner);
      return workspace && routine
        ? {
            role: routine.role,
            groups: routine.groups.filter((group) => group !== "everyone"),
            scopes: [...(routine.ownScopes ?? [])],
            by: workspace.by,
            lent: Object.entries(workspace.lent).map(([server, by]) => ({ server, by })),
          }
        : undefined;
    },
  };
}

/** The context a routine's work is checked and run in: its own where the workspace owns it. */
export async function asRoutine(context: Context, { owner }: Owned): Promise<Context> {
  return isRoutineKey(owner) && owner !== personOf(context)
    ? withPerson(context, routineIn(await currentAccess(context), owner))
    : context;
}

const withPerson = (context: Context, person: Person): Context => ({
  ...context,
  person,
  principalId: routineIdOf(person.email),
  cube: { ...context.cube, owner: person.email },
});

/** The caller to the kernel, who may start and stop the workspace's routine as they would their own. */
export const callerFor = (context: Context, { owner }: Owned): Caller => ({
  ...callerOf(context),
  ...(isRoutineKey(owner) ? { for: owner } : {}),
});

/** The store, able to say who looks after a routine, for the notices its runs leave. */
export const withManagers = (store: RoutineStore, repoDir: string): RoutineStore => ({
  ...store,
  managers: async (owner) => managersIn(await currentAccess({ repoDir }), owner),
});

const ownerChanged = (): CommandError =>
  new CommandError("conflict", "This routine changed just now. Read it again and retry.");

const routinesOf = (context: Context): RoutineStore => kept(context.routines, "Routines are");

/** Writes who has the routine now, unless it changed meanwhile. */
async function hold(
  context: Context,
  routine: Routine,
  change: Omit<RoutineHolding, "updatedAt">,
): Promise<Routine> {
  const updatedAt = nextRoutineRevision(routine.updatedAt, context.now());
  const holding = { ...change, updatedAt };
  if (!(await routinesOf(context).setHolding(routine.id, holding, routine.updatedAt))) {
    throw ownerChanged();
  }
  return { ...routine, ...holding };
}

async function changeEntry(
  context: Context,
  message: string,
  edit: (text: string) => string,
): Promise<void> {
  await changeRepoFile(context, ACCESS_FILE, (before) => {
    if (before === undefined) {
      throw new CommandError("invalid_file", "The client repo has no access.yaml.");
    }
    return { text: edit(before), message, result: undefined };
  });
}

const giveEntry = async (context: Context, entry: RoutineEntry): Promise<void> =>
  changeEntry(context, `Set the access of the routine ${entry.name}`, (text) => {
    // Under the file's lock, since the caller may have lost access while the rest was checked.
    checkCovers(text, context, entry);
    return setRoutine(text, entry);
  });

const dropEntry = async (context: Context, { id, name }: Routine): Promise<void> =>
  changeEntry(context, `Remove the access of the routine ${name}`, (text) =>
    removeRoutineEntry(text, id),
  );

/** The routine as this access would make it, refused where the caller doesn't hold as much. */
function checkCovers(text: string, context: Context, entry: RoutineEntry): Person {
  const access = parseAccess(setRoutine(text, entry));
  const routine = routineIn(access, routineKey(entry.id));
  if (!manages(findPerson(text, personOf(context)), routine)) {
    throw new CommandError(
      "forbidden",
      "You can't give a routine more access than you have. Pick a role, groups and scopes you hold yourself.",
    );
  }
  return routine;
}

/** Refuses what only makes sense while one person owns it. */
function checkCanMove({ kind, check, task }: Routine): void {
  if (kind === "one_off") {
    throw new CommandError("invalid_input", "Only a recurring routine can be the workspace's.");
  }
  if (check) {
    throw new CommandError(
      "invalid_input",
      "This routine watches data as you, so it stays yours. Make one without a check to hand over.",
    );
  }
  if (task && callOf(task).command === APPLY) {
    throw new CommandError(
      "invalid_input",
      "This routine changes another tool as you, so it stays yours.",
    );
  }
}

/** Refuses access the routine couldn't do its work with. */
async function checkWorks(as: Context, commands: Commands, routine: Routine): Promise<void> {
  const { task, skill } = routine;
  if (task) {
    await checkTask(as, commands, task);
    return;
  }
  if (skill !== null) {
    const found = await savedRoutineSkill(as, skill);
    if (found === undefined || found.kind === "personal") {
      throw new CommandError(
        "invalid_input",
        `The routine couldn't use the skill ${skill} with this access. It needs a skill of the workspace's that its groups may use.`,
      );
    }
  }
  await validateContent(as, routine, skill);
}

/** Only an MCP server each person signs in to can be lent, by someone who is signed in to it. */
async function checkCanLend(context: Context, servers: readonly string[]): Promise<void> {
  const known = servers.length === 0 ? [] : await readMcpServers(context.repoDir);
  for (const id of servers) {
    const server = known.find((each) => each.id === id);
    if (server?.signIn !== "person") {
      throw new CommandError("invalid_input", `${id} has no sign-in of yours to lend.`);
    }
    if (!mayUseServer(context.person, server)) {
      throw new CommandError("forbidden", `Only some people here may use ${server.title}.`);
    }
    if ((await context.mcp?.status(server, personOf(context)))?.state !== "ready") {
      throw new CommandError("not_set_up", `Sign in to ${server.title} first, in Settings.`);
    }
  }
}

/** Its earlier runs hold what the agent told whoever had it, so their words don't move with it. */
const forgetRuns = async (context: Context, { id }: Routine): Promise<void> =>
  forgetFrom(openWork(context, []), callerOf(context), originOf(id));

const newChat = async (context: Context, owner: string, routine: Routine) =>
  routine.task
    ? null
    : ((await context.routineRunner?.createConversation(owner, routine.name)) ?? null);

const entryOf = ({ id, name }: Routine, { role, groups = [], scopes = [] }: RoutineAccess) => ({
  ...{ id, name, role, groups, scopes },
});

/** Hands the caller's routine to the workspace with this access, or changes the access of one it has. */
export async function transferRoutine(
  context: Context,
  commands: Commands,
  routine: Routine,
  { lend = [], ...access }: Omit<RoutineTransferInput, "id">,
): Promise<Routine> {
  checkCanMove(routine);
  const entry = entryOf(routine, access);
  const as = checkCovers(await readAccessFile(context.repoDir), context, entry);
  await checkWorks(withPerson(context, as), commands, routine);
  await checkCanLend(context, lend);
  const me = personOf(context);
  const mine = Object.fromEntries(lend.map((server) => [server, me]));
  await giveEntry(context, entry);
  if (routine.workspace) {
    const { conversation, grants, owner } = routine;
    const workspace = { ...routine.workspace, lent: { ...routine.workspace.lent, ...mine } };
    return hold(context, routine, { owner, workspace, conversation, grants });
  }
  const owner = routineKey(routine.id);
  try {
    const moved = await hold(context, routine, {
      ...{ owner, workspace: { by: me, lent: mine }, grants: [] },
      conversation: await newChat(context, owner, routine),
    });
    await forgetRuns(context, routine);
    return moved;
  } catch (error) {
    // Access that nothing uses is never left behind.
    if ((await routinesOf(context).get(routine.id))?.owner !== owner) {
      await dropEntry(context, routine);
    }
    throw error;
  }
}

/** Makes the workspace's routine the caller's own: their access, a new chat, and nothing allowed ahead. */
export async function takeRoutine(context: Context, routine: Routine): Promise<Routine> {
  if (!routine.workspace) {
    throw new CommandError("invalid_input", "This routine is already yours.");
  }
  const owner = personOf(context);
  if (routine.state === "active") {
    await checkActiveLimit(context, owner, routine);
  }
  const taken = await hold(context, routine, {
    ...{ owner, workspace: null, grants: [] },
    conversation: await newChat(context, owner, routine),
  });
  await dropEntry(context, routine);
  await forgetRuns(context, routine);
  return taken;
}

/** Lends the caller's own sign-in to the routine, or takes it back, which its lender always may. */
export async function lendRoutine(
  context: Context,
  routine: Routine,
  { server, lend }: { readonly server: string; readonly lend: boolean },
): Promise<Routine> {
  const { workspace, owner, conversation, grants } = routine;
  if (!workspace) {
    throw new CommandError(
      "invalid_input",
      "This routine is a person's, so it already uses that person's sign-ins.",
    );
  }
  if (lend) {
    await checkCanLend(context, [server]);
  } else if (workspace.lent[server] !== personOf(context)) {
    throw new CommandError("not_found", `You haven't lent this routine a sign-in to ${server}.`);
  }
  const { [server]: _mine, ...others } = workspace.lent;
  const lent = lend ? { ...others, [server]: personOf(context) } : others;
  return hold(context, routine, { owner, conversation, grants, workspace: { ...workspace, lent } });
}

/**
 * Keeps the part someone who left had in the workspace's routines under another name: each sign-in
 * they lent, and that they handed one over. Whoever has their address next lends nothing, and a
 * routine that needs the sign-in still pauses to ask for another (lenderGone).
 */
export async function retireLender(
  context: Context,
  person: string,
  former: string,
): Promise<void> {
  const nameOf = (name: string): string => (name === person ? former : name);
  for (const routine of (await context.routines?.list()) ?? []) {
    const { workspace, owner, conversation, grants } = routine;
    if (!workspace || ![workspace.by, ...Object.values(workspace.lent)].includes(person)) {
      continue;
    }
    const lent = Object.fromEntries(
      Object.entries(workspace.lent).map(([server, by]) => [server, nameOf(by)]),
    );
    await hold(context, routine, {
      ...{ owner, conversation, grants },
      workspace: { by: nameOf(workspace.by), lent },
    });
  }
}

/**
 * Before someone changes what the workspace's routine does: everyone else's lent sign-in stops
 * being used, since they agreed to what it did before.
 */
export async function onlyOwnSignIns(context: Context, routine: Routine): Promise<Routine> {
  const { workspace, owner, conversation, grants } = routine;
  const me = context.approvedBy ?? personOf(context);
  const lent = Object.entries(workspace?.lent ?? {});
  const mine = lent.filter(([, by]) => by === me);
  return workspace && mine.length < lent.length
    ? hold(context, routine, {
        ...{ owner, conversation, grants },
        workspace: { ...workspace, lent: Object.fromEntries(mine) },
      })
    : routine;
}

/** Keeps the name in access.yaml the one the routine has. */
export async function renameEntry(context: Context, routine: Routine, name: string): Promise<void> {
  if (!routine.workspace || routine.name === name) {
    return;
  }
  const found = routineIn(await currentAccess(context), routine.owner);
  const { role, groups, ownScopes = [] } = found;
  const entry = { id: routine.id, name, role, scopes: ownScopes };
  await giveEntry(context, { ...entry, groups: groups.filter((group) => group !== "everyone") });
}

/** Ends the access of a routine that is being removed. */
export async function endAccess(context: Context, routine: Routine): Promise<void> {
  if (routine.workspace) {
    await dropEntry(context, routine);
  }
}

/** Whether the lender is still here, may still use the server, and is signed in to it. */
async function stillLends(
  { repoDir, mcp }: Pick<Context, "repoDir" | "mcp">,
  server: McpServer,
  by: string,
): Promise<boolean> {
  if (!(await accessLists(repoDir, by))) {
    return false;
  }
  const lender = findPerson(await readAccessFile(repoDir), by);
  return mayUseServer(lender, server) && (await mcp?.status(server, by))?.state !== "sign_in";
}

/**
 * Why the routine can't go on with a sign-in it was lent, once its lender signed out or left. A
 * server that was removed, or that signs in another way now, is no longer waited for.
 */
export async function lenderGone(
  { repoDir, mcp }: Pick<Context, "repoDir" | "mcp">,
  { workspace }: Pick<StoredRoutine, "workspace">,
): Promise<string | undefined> {
  const lent = Object.entries(workspace?.lent ?? {});
  const servers = lent.length === 0 ? [] : await readMcpServers(repoDir);
  for (const [id, by] of lent) {
    const server = servers.find((each) => each.id === id && each.signIn === "person");
    if (server === undefined) {
      continue;
    }
    if (!(await stillLends({ repoDir, mcp }, server, by))) {
      return `It read ${server.title} with ${by}'s sign-in, which has ended. Lend it yours in its chat, then turn it on again.`;
    }
  }
  return undefined;
}

/** Whose sign-in to the server a call by this routine uses. */
export async function lenderOf(context: Context, server: string): Promise<string | undefined> {
  const routine = await context.routines?.get(routineIdOf(personOf(context)));
  return routine?.workspace?.lent[server];
}
