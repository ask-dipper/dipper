// People (concept/settings.md#workspace): everyone who can sign in, for an admin, who changes each
// person's role, groups, and scopes in place, adds a person, and removes one. Each change runs
// the same command the chat does, and commits access.yaml as the admin.
import type { AccessList } from "@dipper/core/browser";
import { useId, useState, type ReactNode } from "react";
import { Button } from "../../../vendor/shadcn/button.tsx";
import { Checkbox } from "../../../vendor/shadcn/checkbox.tsx";
import { Input } from "../../../vendor/shadcn/input.tsx";
import type { Session } from "../../api.ts";
import { Loaded } from "../../states/loaded.tsx";
import type { PeopleCommands, Role } from "../../stack-api.ts";
import { useAccessChanges, type Change, type Draw } from "./access-changes.ts";
import { BulkBar } from "./bulk-bar.tsx";
import { ActionTable } from "../../components/action-table.tsx";
import { SearchBox } from "../../components/search-box.tsx";
import { Section, SettingsPanel } from "./parts.tsx";
import { PersonRow } from "./people-row.tsx";
import { RolePicker } from "./role-picker.tsx";

export type PeopleApi = PeopleCommands;

interface PeopleProps {
  readonly api: PeopleApi;
  readonly session: Session;
}

const ADD_PERSON = ["add person"];

export function PeopleSection({ api, session }: PeopleProps): ReactNode {
  const { load, problem, change, draw, busy } = useAccessChanges(api);
  return (
    <SettingsPanel
      title="People"
      intro="Everyone who can sign in. A role decides what a person can do, a group opens apps and hubs, and a scope shows sensitive values inside them. Each change is saved as you make it."
    >
      <Loaded load={load}>
        {(access) => (
          <>
            <Section title="Add a person">
              <AddPerson change={change} busy={busy(ADD_PERSON)} invites={access.invites} />
            </Section>
            <Section title="Everyone">
              <Everyone
                access={access}
                me={session.current}
                problem={problem}
                change={change}
                draw={draw}
              />
            </Section>
          </>
        )}
      </Loaded>
    </SettingsPanel>
  );
}

interface EveryoneProps {
  readonly access: AccessList;
  readonly me: string | null;
  readonly problem: string | undefined;
  readonly change: Change;
  readonly draw: Draw;
}

function Everyone({ access, me, problem, change, draw }: EveryoneProps): ReactNode {
  const [typed, setTyped] = useState("");
  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set());
  const wanted = typed.trim().toLowerCase();
  const shown = access.people.filter(({ email }) => email.toLowerCase().includes(wanted));
  // Someone removed since they were ticked is no longer selected.
  const selected = access.people.map(({ email }) => email).filter((email) => ticked.has(email));
  const tick = (email: string, on: boolean) => {
    setTicked(new Set(on ? [...selected, email] : selected.filter((other) => other !== email)));
  };
  return (
    <>
      <div className="px-5 pt-4">
        <SearchBox label="Find a person" words={typed} onWords={setTyped} className="max-w-72" />
      </div>
      {selected.length === 0 ? null : (
        <BulkBar
          access={access}
          people={selected}
          me={me}
          draw={draw}
          onClear={() => {
            setTicked(new Set());
          }}
        />
      )}
      <ActionTable
        headings={["Person", "Role", "Groups", "Scopes"]}
        problem={problem}
        empty={shown.length === 0 ? "Nobody by that email." : undefined}
      >
        {shown.map((person) => (
          <PersonRow
            key={person.email}
            person={person}
            access={access}
            self={person.email.toLowerCase() === me?.toLowerCase()}
            change={change}
            draw={draw}
            ticked={ticked.has(person.email)}
            onTick={tick}
          />
        ))}
      </ActionTable>
    </>
  );
}

interface AddPersonProps {
  readonly change: Change;
  readonly busy: boolean;
  /** Whether this Dipper can email the person that they can sign in. */
  readonly invites: boolean;
}

function AddPerson({ change, busy, invites }: AddPersonProps): ReactNode {
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<Role>("viewer");
  const [invite, setInvite] = useState(true);
  return (
    <form
      className="flex flex-wrap items-end gap-3 p-5"
      onSubmit={(event) => {
        event.preventDefault();
        if (!email.includes("@")) {
          return;
        }
        void change(ADD_PERSON, async (api) => {
          const added = await api.addPerson(email.trim(), role);
          // Someone adding several people may have typed the next one by now.
          setEmail((now) => (now === email ? "" : now));
          if (invites && invite) {
            await api.invitePerson(added.email);
          }
        });
      }}
    >
      <label className="flex min-w-56 flex-1 flex-col gap-1.5 text-label font-medium">
        Email
        <Input
          className="h-8"
          type="email"
          value={email}
          placeholder="sam@acme.com"
          onChange={(event) => {
            setEmail(event.target.value);
          }}
        />
      </label>
      <div className="flex w-40 flex-col gap-1.5 text-label font-medium">
        <span aria-hidden="true">Role</span>
        <RolePicker label="Role" role={role} onRole={setRole} />
      </div>
      <Button type="submit" size="sm" disabled={busy || !email.includes("@")}>
        {invites && invite ? "Add and invite" : "Add person"}
      </Button>
      <InviteChoice invites={invites} invite={invite} onChange={setInvite} />
    </form>
  );
}

interface InviteChoiceProps {
  readonly invites: boolean;
  readonly invite: boolean;
  readonly onChange: (invite: boolean) => void;
}

/** Whether adding the person also emails them, or why it can't. */
function InviteChoice({ invites, invite, onChange }: InviteChoiceProps): ReactNode {
  const inviteId = useId();
  if (!invites) {
    return (
      <p className="basis-full text-label text-fg-3">
        This Dipper sends no email, so tell them yourself that they can sign in.
      </p>
    );
  }
  return (
    <span className="flex basis-full items-center gap-2 text-label text-fg-2">
      <Checkbox
        id={inviteId}
        checked={invite}
        onCheckedChange={(on) => {
          onChange(on === true);
        }}
      />
      <label htmlFor={inviteId}>Email them that they can sign in</label>
    </span>
  );
}
