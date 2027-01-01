// What routines' emails need from the process that sends them, for the scheduler and for
// routine.run (concept/routines.md#the-routine).
import { findPerson } from "../access/access.ts";
import { readAccessFile } from "../access/file.ts";
import type { SendMail } from "../email.ts";
import { seesContacts } from "../privacy/mask.ts";
import type { RoutineEmail } from "./store.ts";

/** Nothing on a stack with no email set up. */
export function routineEmail(
  send: SendMail | undefined,
  { repoDir, pagesUrl }: { readonly repoDir: string; readonly pagesUrl: string | undefined },
): RoutineEmail | undefined {
  return send === undefined
    ? undefined
    : {
        send,
        pagesUrl,
        seesPersonal: async (owner) =>
          seesContacts(findPerson(await readAccessFile(repoDir), owner).scopes),
      };
}
