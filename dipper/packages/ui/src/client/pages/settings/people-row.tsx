// One person on the People page: their role and admin flag, the groups they are in, the scopes
// they hold, and a button that takes them off the list. Each change is saved as it is made.
import type { AccessList, PersonInfo } from "@dipper/core/browser";
import { useState, type ReactNode } from "react";
import { ConfirmRemove } from "../../components/confirm-remove.tsx";
import { Button } from "../../../vendor/shadcn/button.tsx";
import { Checkbox } from "../../../vendor/shadcn/checkbox.tsx";
import { TableCell, TableRow } from "../../../vendor/shadcn/table.tsx";
import { ROLE_NAMES } from "../../data/person.ts";
import type { Holding } from "../../stack-api.ts";
import type { Change, Draw } from "./access-changes.ts";
import { people } from "./access-patches.ts";
import { PickMany, type PickOption } from "./pick-many.tsx";
import { RolePicker } from "./role-picker.tsx";

export interface PersonRowProps {
  readonly person: PersonInfo;
  readonly access: AccessList;
  /** Whether this is the person looking. Nobody changes their own role or removes themselves. */
  readonly self: boolean;
  readonly change: Change;
  readonly draw: Draw;
  /** Whether the person is ticked for a change to several people at once. */
  readonly ticked: boolean;
  readonly onTick: (email: string, on: boolean) => void;
}

/** Why the person's role can't be changed here, if it can't. Dipper's host changes its account. */
function noteOf(person: PersonInfo, self: boolean): string | undefined {
  if (person.support) {
    return "Dipper’s support account";
  }
  return self ? "You" : undefined;
}

interface HeldProps {
  readonly kind: Holding["kind"];
  readonly person: PersonInfo;
  readonly options: readonly PickOption[];
  readonly change: Change;
  readonly draw: Draw;
}

/** The person's groups, or the scopes they hold directly, as one list to tick. */
function Held({ kind, person, options, change, draw }: HeldProps): ReactNode {
  const { email } = person;
  return (
    <PickMany
      label={`${kind === "group" ? "Groups" : "Scopes"} of ${email}`}
      recipient={{ kind, email }}
      options={options}
      held={kind === "group" ? person.groups : person.scopes}
      disabled={person.support}
      change={change}
      draw={draw}
    />
  );
}

type NameProps = Pick<PersonRowProps, "person" | "ticked" | "onTick"> & {
  readonly note: string | undefined;
  /** Sends the invite again, where this Dipper sends email and they haven't signed in. */
  readonly onInvite: ((onSent: () => void) => void) | undefined;
};

/** Says the person hasn't signed in, with a button to email them again where Dipper sends email. */
function NotSignedIn({ email, onInvite }: { email: string } & Pick<NameProps, "onInvite">) {
  const [sent, setSent] = useState(false);
  return (
    <span className="flex items-center gap-2 text-caption font-normal text-fg-3">
      {onInvite === undefined ? "Not signed in yet" : "Invited, not signed in yet"}
      {onInvite === undefined ? null : (
        <Button
          size="xs"
          variant="ghost"
          aria-label={sent ? `Sent the invite to ${email}` : `Send the invite to ${email} again`}
          disabled={sent}
          onClick={() => {
            onInvite(() => {
              setSent(true);
            });
          }}
        >
          {sent ? "Sent" : "Send again"}
        </Button>
      )}
    </span>
  );
}

/** The person's email, with a box to tick them for a change to several people at once. */
function Name({ person, note, ticked, onTick, onInvite }: NameProps): ReactNode {
  const { email } = person;
  return (
    <span className="flex items-start gap-2.5 py-1.5">
      {person.support ? (
        <span className="size-4 shrink-0" />
      ) : (
        <Checkbox
          className="mt-0.5"
          aria-label={`Select ${email}`}
          checked={ticked}
          onCheckedChange={(on) => {
            onTick(email, on === true);
          }}
        />
      )}
      <span className="flex flex-col gap-0.5">
        {email}
        {note === undefined ? null : (
          <span className="text-caption font-normal text-fg-3">{note}</span>
        )}
        {person.signedIn === false ? <NotSignedIn email={email} onInvite={onInvite} /> : null}
      </span>
    </span>
  );
}

export function PersonRow(props: PersonRowProps): ReactNode {
  const { person, access, self, change, draw } = props;
  const { email } = person;
  const note = noteOf(person, self);
  const locked = note !== undefined;
  const scopes = access.scopes.map((scope) => ({
    ...scope,
    fixed: person.groupScopes.includes(scope.name) ? "Comes with a group" : undefined,
  }));
  return (
    <TableRow>
      <TableCell className="align-top font-medium">
        <Name
          person={person}
          note={note}
          ticked={props.ticked}
          onTick={props.onTick}
          onInvite={
            access.invites && !person.support
              ? (onSent) => {
                  void change(["invite person", email], async (api) =>
                    api.invitePerson(email).then(onSent),
                  );
                }
              : undefined
          }
        />
      </TableCell>
      <TableCell className="align-top">
        <RoleAndAdmin person={person} locked={locked} draw={draw} />
      </TableCell>
      <TableCell className="align-top">
        <Held kind="group" person={person} options={access.groups} {...{ change, draw }} />
      </TableCell>
      <TableCell className="align-top">
        <Held kind="scope" person={person} options={scopes} {...{ change, draw }} />
      </TableCell>
      <TableCell className="text-right align-top">
        {locked ? null : (
          <ConfirmRemove
            name={email}
            onConfirm={async () =>
              change(["remove person", email], async (api) => api.removePerson(email))
            }
          />
        )}
      </TableCell>
    </TableRow>
  );
}

type RoleProps = Pick<PersonRowProps, "person" | "draw"> & { readonly locked: boolean };

function RoleAndAdmin({ person, locked, draw }: RoleProps): ReactNode {
  const { email, role, admin } = person;
  if (locked) {
    const label = ROLE_NAMES[role];
    return <span className="block py-1.5">{admin ? `${label}, admin` : label}</span>;
  }
  return (
    <RolePicker
      label={`Role of ${email}`}
      role={role}
      admin={admin}
      onRole={(picked) => {
        draw(people([email], { role: picked }), async (api) =>
          api.changePerson(email, { role: picked }),
        );
      }}
      onAdmin={(on) => {
        draw(people([email], { admin: on }), async (api) => api.changePerson(email, { admin: on }));
      }}
    />
  );
}
