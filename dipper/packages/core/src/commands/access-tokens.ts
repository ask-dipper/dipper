// Revoke browser sessions, app grants, API tokens and MCP sign-ins when someone joins or leaves. Removing
// access takes effect at once. Listing an address again also clears credentials that a direct
// edit of access.yaml could have left behind (concept/access.md, API tokens).
import { parseAccess, type Access } from "../access/access.ts";
import type { Context } from "../command.ts";
import { CommandError } from "../errors.ts";
import { listed } from "../listed.ts";
import type { Editor } from "./access-change.ts";

const emailsOf = (access: Access): Set<string> =>
  new Set(access.people.map(({ email }) => email.toLowerCase()));

/**
 * The editor, noting in `moved` each email, in lowercase, its change takes off access.yaml or
 * puts on it.
 */
export function noteMoves<T>(editor: Editor<T>, moved: Set<string>): Editor<T> {
  return (before, access) => {
    const edit = editor(before, access);
    const was = emailsOf(access);
    const now = emailsOf(parseAccess(edit.text));
    for (const email of [...was, ...now]) {
      if (was.has(email) !== now.has(email)) {
        moved.add(email);
      }
    }
    return edit;
  };
}

/**
 * Where nobody signs in, as in the CLI, there is no store. Sign-in revokes a removed
 * person's credentials on the first refusal instead (sign-in.ts).
 */
export async function revokeTokensOf(context: Context, emails: ReadonlySet<string>): Promise<void> {
  const { tokens, mcp } = context;
  try {
    for (const email of emails) {
      await tokens?.revokeAll(email);
      await mcp?.forgetPerson(email);
    }
  } catch (error) {
    throw new CommandError(
      "upstream",
      `access.yaml changed, but Dipper couldn't revoke all sessions, app grants, API tokens and MCP sign-ins for ${listed([...emails])}. Unlisted people are still refused. Check sign-in storage before restoring access.`,
      { cause: error },
    );
  }
}
