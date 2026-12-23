// access.person.invite (concept/access.md#invites): emails a listed person that they can sign
// in. It changes nothing in access.yaml, since listing the person is what lets them in.
import Type from "typebox";
import { parseAccess } from "../access/access.ts";
import { readAccessFile } from "../access/file.ts";
import { listedPerson } from "../access/rules.ts";
import { defineCommand } from "../command.ts";
import { CommandError } from "../errors.ts";
import { strict } from "../strict.ts";
import { Email, MANAGERS } from "./access-change.ts";

export const accessPersonInvite = defineCommand({
  name: "access.person.invite",
  description:
    "Emails a person access.yaml lists that they can sign in to Dipper, with who invited them and a link to the sign-in page. The link signs nobody in by itself. List them first with access.edit's op that adds a person. One invite an hour goes to each person. Refused where this Dipper sends no email. Admins and developers only.",
  input: Type.Object({ email: Email }, strict),
  output: Type.Object({ email: Type.String(), sent: Type.Literal(true) }, strict),
  effects: "write",
  ...MANAGERS,
  run: async ({ email }, context) => {
    const { invites } = context;
    if (invites === undefined) {
      const why =
        context.signsIn === true && context.accounts === undefined
          ? "Dipper's web server sends invites, so this needs it running. Start it and try again, or"
          : "This Dipper sends no email, so";
      throw new CommandError("not_set_up", `${why} tell them yourself that they can sign in.`);
    }
    const person = listedPerson(parseAccess(await readAccessFile(context.repoDir)), email);
    if (person.support) {
      throw new CommandError("forbidden", `${person.email} is Dipper's support account.`);
    }
    if (!(await invites.send({ to: person.email, from: context.person.email }))) {
      throw new CommandError(
        "invalid_input",
        `An invite went to ${person.email} in the last hour. Try again later.`,
      );
    }
    return { result: { email: person.email, sent: true as const } };
  },
});
