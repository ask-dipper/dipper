// What a function may reach (concept/connections.md#making-changes): the services its code names,
// whether this person may run it with them, and which of them it can change.
import { mayRun } from "../calls/command.ts";
import type { Context } from "../command.ts";
import { CODE_PUBLISHERS } from "../drafts/authored.ts";
import { CommandError } from "../errors.ts";
import { appOf, type Bundle } from "../functions/shared.ts";
import { readMcpServers } from "../mcp/file.ts";
import { changesNothing } from "./apply.ts";
import type { Reached } from "./propose.ts";
import { mayUse } from "./rules.ts";

/**
 * Refuses a run that would reach an outside service from an app's own function, which whoever edits
 * the app publishes, or an outside API with a draft, unless the person may publish it: a developer
 * or an admin has to have read code that uses the company's key.
 */
export function checkPublished({ person }: Context, name: string, bundle: Bundle): void {
  if (bundle.connections.length === 0 && bundle.servers.length === 0) {
    return;
  }
  const own = Object.keys(bundle.sources).find((each) => appOf(each) !== undefined);
  if (own !== undefined) {
    throw new CommandError(
      "forbidden",
      `${own} is an app's own function, which can't reach an outside service. Save it for everyone with function.draft first.`,
    );
  }
  // An MCP server is read as whoever runs the function, who could make the same calls in chat, and
  // an editor sees no draft but their own. A connection's key is the company's.
  const [draft] = bundle.connections.length > 0 ? bundle.drafts : [];
  if (draft !== undefined && !mayRun(person, CODE_PUBLISHERS)) {
    throw new CommandError(
      "forbidden",
      `${name} reaches an outside API, so until ${draft} is published only a developer or an admin can run it.`,
    );
  }
}

/**
 * The tools its code names, and which of them it can change. Refuses someone who may not use one
 * of the connections. Each call of an MCP server's tool is checked as it is made (mcp-tools.ts).
 */
export async function reachOf(context: Context, name: string, bundle: Bundle): Promise<Reached> {
  const { connections, person, repoDir } = context;
  const named = await Promise.all(bundle.connections.map(async (id) => connections?.get(id)));
  const found = named.filter((each) => each !== undefined);
  const changing = found.filter(({ changes }) => changes === true);
  const kept = changing.find((each) => !mayUse(each, person));
  if (kept !== undefined) {
    throw new CommandError(
      "forbidden",
      `${name} can change things in ${kept.title}, so only developers, admins and the people an admin named for ${kept.id} can run it. Ask an admin to add you with connection.share.`,
    );
  }
  const known = bundle.servers.length === 0 ? [] : await readMcpServers(repoDir);
  const servers = known.filter(({ id }) => bundle.servers.includes(id));
  const titles = servers.map(({ title }) => title);
  return {
    changing: [...changing.map(({ title }) => title), ...titles],
    all: [...found.map(({ title }) => title), ...titles],
    asYou: servers.some(({ signIn }) => signIn === "person"),
  };
}

/** Refuses changes the person may not make through this function, and one that makes none. */
export async function checkApply(context: Context, name: string, bundle: Bundle): Promise<void> {
  checkPublished(context, name, bundle);
  const { changing } = await reachOf(context, name, bundle);
  if (changing.length === 0) {
    throw changesNothing(name);
  }
}
