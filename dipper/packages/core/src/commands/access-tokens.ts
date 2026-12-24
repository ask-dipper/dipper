// Revoke browser sessions, app grants, API tokens and MCP sign-ins when someone joins or leaves. Removing
// access takes effect at once. Listing an address again also clears credentials that a direct
// edit of access.yaml could have left behind (concept/access.md, API tokens).
import { parseAccess, type Access } from "../access/access.ts";
import type { Context } from "../command.ts";
import type { SignInsEnded } from "../access/result.ts";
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

const notEnded = (emails: readonly string[]): string =>
  `Dipper's web server isn't running this command, so it couldn't end the old sign-ins, connected apps, and API tokens of ${listed(emails)}. Anyone taken off access.yaml is still refused at once. But old ones work again for anyone who is listed again before Dipper next refuses them. Start the web server, then end any left with session.revoke, connection.revoke, and token.revoke.`;

/**
 * Ends the credentials of everyone who joined or left, and says whether it could. Says nothing
 * when nobody did, or where nobody signs in. Without the web server there is no store: sign-in then
 * revokes a removed person's credentials when it first refuses them (sign-in.ts), which never
 * happens to someone listed again before they come back, so the result says so.
 */
export async function revokeTokensOf(
  context: Context,
  emails: ReadonlySet<string>,
): Promise<SignInsEnded | undefined> {
  const { tokens, mcp, signsIn } = context;
  if (emails.size === 0) {
    return undefined;
  }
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
  if (tokens !== undefined) {
    return { ended: true };
  }
  return signsIn === true ? { ended: false, note: notEnded([...emails]) } : undefined;
}
