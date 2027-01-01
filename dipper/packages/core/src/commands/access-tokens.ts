// Revoke browser sessions, app grants, API tokens and MCP sign-ins when someone joins or leaves. Removing
// access takes effect at once. Listing an address again also clears credentials that a direct
// edit of access.yaml could have left behind (concept/access.md, API tokens).
import { listPeople, parseAccess, type Access } from "../access/access.ts";
import type { Context } from "../command.ts";
import type { SignInsEnded } from "../access/result.ts";
import { CommandError } from "../errors.ts";
import { listed } from "../listed.ts";
import type { Editor } from "./access-change.ts";

/** The emails access.yaml lists, in lowercase. */
export const listedIn = (text: string): Set<string> =>
  new Set(listPeople(text).map((email) => email.toLowerCase()));

const namesIn = ({ groups, scopes }: Access): string[] =>
  [...groups, ...scopes].map(({ name }) => name);

/** The emails, in lowercase, that a change puts on access.yaml and takes off it. */
export interface Moves {
  readonly joined: Set<string>;
  readonly left: Set<string>;
  /** The groups and scopes it adds. */
  readonly named: Set<string>;
}

/** The editor, noting whom its change lists and takes off. */
export function noteMoves<T>(editor: Editor<T>, { joined, left, named }: Moves): Editor<T> {
  return (text, access) => {
    const edit = editor(text, access);
    const was = listedIn(text);
    const now = listedIn(edit.text);
    for (const email of now) {
      if (!was.has(email)) {
        joined.add(email);
      }
    }
    const before = new Set(namesIn(access));
    for (const name of namesIn(parseAccess(edit.text))) {
      if (!before.has(name)) {
        named.add(name);
      }
    }
    for (const email of was) {
      if (!now.has(email)) {
        left.add(email);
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
 * happens to someone listed again before they come back, so the result says so. A failure also says
 * `also`, what else the change left undone.
 */
export async function revokeTokensOf(
  context: Context,
  { joined, left }: Moves,
  also?: string,
): Promise<SignInsEnded | undefined> {
  const emails = new Set([...left, ...joined]);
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
      `access.yaml changed, but Dipper couldn't revoke all sessions, app grants, API tokens and MCP sign-ins for ${listed([...emails])}. Unlisted people are still refused. Check sign-in storage before restoring access.${also === undefined ? "" : ` ${also}`}`,
      { cause: error },
    );
  }
  if (tokens !== undefined) {
    return { ended: true };
  }
  return signsIn === true ? { ended: false, note: notEnded([...emails]) } : undefined;
}
