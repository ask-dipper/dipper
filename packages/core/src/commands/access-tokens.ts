// A change to access.yaml revokes the API tokens of everyone it takes off or puts on
// (concept/access.md, API tokens: "Removing a person revokes their tokens"). Taking someone off
// deletes their tokens; putting an address on deletes any left from an earlier listing, such as
// one a hand edit of access.yaml removed, so adding a person back never brings a token back.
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
 * Revokes every token of these people. Where nobody signs in, as in the CLI, there is no store:
 * sign-in deletes a removed person's tokens the first time one is refused instead (sign-in.ts).
 */
export async function revokeTokensOf(context: Context, emails: ReadonlySet<string>): Promise<void> {
  const { tokens } = context;
  if (tokens === undefined || emails.size === 0) {
    return;
  }
  try {
    for (const email of emails) {
      await tokens.revokeAll(email);
    }
  } catch (error) {
    throw new CommandError(
      "upstream",
      `access.yaml changed, but Dipper couldn't revoke the API tokens of ${listed([...emails])}. A token of someone access.yaml doesn't list is refused; revoke any other on the All tokens page.`,
      { cause: error },
    );
  }
}
