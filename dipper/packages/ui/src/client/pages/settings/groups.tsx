// Groups and scopes (concept/settings.md#workspace): every group with what it is for, who is in
// it, and the scopes it carries, and every scope with what it shows and who holds it. An admin
// adds one, changes what it says, and picks the scopes a group carries.
import { counted } from "../../data/format.ts";
import type { AccessList, GroupMembers, ScopeMembers } from "@dipper/core/browser";
import { useState, type ReactNode } from "react";
import { Button } from "../../../vendor/shadcn/button.tsx";
import { Input } from "../../../vendor/shadcn/input.tsx";
import { Loaded } from "../../states/loaded.tsx";
import type { Named, PeopleCommands } from "../../stack-api.ts";
import { ABOUT_LIMIT, About } from "./about.tsx";
import { useAccessChanges, type Change, type Draw } from "./access-changes.ts";
import { Problem } from "../../states/problem.tsx";
import { Tag } from "../../components/tag.tsx";
import { Section, SettingsPanel } from "./parts.tsx";
import { NamedMenu, type NamedMenuProps } from "./named-menu.tsx";
import { NAME, PickMany } from "./pick-many.tsx";

export function GroupsSection({ api }: { readonly api: PeopleCommands }): ReactNode {
  const { load, problem, change, draw, busy, reload } = useAccessChanges(api);
  return (
    <SettingsPanel
      title="Groups and scopes"
      intro="A group opens the apps and hubs shared with it. A scope shows sensitive values inside them, and never opens an app. A group can carry scopes, so everyone in it holds them."
    >
      <Problem text={problem} />
      <Loaded load={load}>
        {(access) => (
          <>
            <Section title="Groups">
              <NewNamed noun="group" change={change} busy={busy(newNamedKey("group"))} />
              <Groups access={access} {...{ change, draw }} moves={{ api, onChanged: reload }} />
            </Section>
            <Section title="Scopes">
              <NewNamed noun="scope" change={change} busy={busy(newNamedKey("scope"))} />
              <Scopes access={access} {...{ change, draw }} moves={{ api, onChanged: reload }} />
            </Section>
          </>
        )}
      </Loaded>
    </SettingsPanel>
  );
}

interface GroupsProps {
  readonly access: AccessList;
  readonly change: Change;
  readonly draw: Draw;
  /** What renaming and removing a group or a scope run, and what they call once done. */
  readonly moves: Pick<NamedMenuProps, "api" | "onChanged">;
}

function Groups(props: GroupsProps): ReactNode {
  const { access } = props;
  if (access.groups.length === 0) {
    return <p className="px-5 py-6 text-body text-fg-3">There are no groups yet.</p>;
  }
  return (
    <ul aria-label="Every group" className="divide-y">
      {access.groups.map((group) => (
        <GroupEntry key={group.name} {...props} group={group} />
      ))}
    </ul>
  );
}

function GroupEntry({ group, ...shared }: GroupsProps & { group: GroupMembers }) {
  const { name, people } = group;
  return (
    <Entry
      {...shared}
      kind="group"
      entry={group}
      holders={people.length}
      note={counted(people.length, "person", "people")}
    >
      <Line label="People">
        <Tags names={people} none="Nobody yet" />
      </Line>
      <Line label="Scopes">
        <div className="w-full max-w-sm">
          <PickMany
            label={`Scopes ${name} carries`}
            recipient={{ kind: "scope", group: name }}
            options={shared.access.scopes}
            held={group.scopes}
            disabled={false}
            change={shared.change}
            draw={shared.draw}
          />
        </div>
      </Line>
    </Entry>
  );
}

/** How many people hold the scope, directly or through a group that carries it. */
function holdersOf(scope: ScopeMembers, access: AccessList): number {
  const through = access.groups.filter(({ name }) => scope.groups.includes(name));
  return new Set([...scope.people, ...through.flatMap(({ people }) => people)]).size;
}

function Scopes(props: GroupsProps): ReactNode {
  const { access } = props;
  return (
    <ul aria-label="Every scope" className="divide-y">
      {access.scopes.map((scope) => (
        <Entry
          key={scope.name}
          {...props}
          kind="scope"
          entry={scope}
          holders={holdersOf(scope, access)}
          note={scope.builtIn ? "Built in" : undefined}
        >
          <Line label="Held by">
            <Tags
              names={[...scope.groups.map((group) => `everyone in ${group}`), ...scope.people]}
              none="Nobody yet"
            />
          </Line>
        </Entry>
      ))}
    </ul>
  );
}

interface EntryProps extends GroupsProps {
  readonly kind: Named["kind"];
  readonly entry: Pick<GroupMembers | ScopeMembers, "name" | "description" | "builtIn">;
  readonly holders: number;
  readonly note: string | undefined;
  readonly children: ReactNode;
}

/** One group or scope: its name on the left, and what it says and who has it on the right. */
function Entry(props: EntryProps): ReactNode {
  const { kind, entry, holders, note, children, access, draw, moves } = props;
  const { name, description, builtIn } = entry;
  const named: Named = { kind, name };
  return (
    <li
      aria-label={name}
      className="grid grid-cols-[minmax(0,1fr)_2rem] gap-x-3 gap-y-3 px-5 py-4 md:grid-cols-[160px_minmax(0,1fr)_2rem] md:gap-x-6"
    >
      <span className="flex flex-col gap-0.5 md:pt-1">
        <span className="text-body font-semibold text-foreground">{name}</span>
        {note === undefined ? null : <span className="text-caption text-fg-3">{note}</span>}
      </span>
      <div className="col-start-1 row-start-2 flex min-w-0 flex-col gap-3 md:col-start-2 md:row-start-1">
        <About named={named} text={description} draw={draw} />
        {children}
      </div>
      <div className="col-start-2 row-start-1 md:col-start-3">
        {builtIn ? null : (
          <NamedMenu
            {...moves}
            named={named}
            holders={holders}
            taken={[...access.groups, ...access.scopes].map((other) => other.name)}
          />
        )}
      </div>
    </li>
  );
}

/** A quiet label before what it names, such as the people in a group. */
function Line({ label, children }: { readonly label: string; readonly children: ReactNode }) {
  return (
    <div className="flex flex-wrap items-start gap-x-4 gap-y-1">
      <span className="w-16 shrink-0 pt-1 text-caption font-medium text-fg-3">{label}</span>
      <div className="flex min-w-0 grow basis-56">{children}</div>
    </div>
  );
}

function Tags({ names, none }: { readonly names: readonly string[]; readonly none: string }) {
  if (names.length === 0) {
    return <span className="pt-0.5 text-label text-fg-3">{none}</span>;
  }
  return (
    <ul className="flex flex-wrap gap-1.5">
      {names.map((name) => (
        <li key={name}>
          <Tag wrap>{name}</Tag>
        </li>
      ))}
    </ul>
  );
}

const newNamedKey = (noun: Named["kind"]): readonly string[] => ["new named", noun];

interface NewNamedProps {
  readonly noun: Named["kind"];
  readonly change: Change;
  readonly busy: boolean;
}

/** A new group or scope: its name as access.yaml takes it, and what it is for. */
function NewNamed({ noun, change, busy }: NewNamedProps): ReactNode {
  const [name, setName] = useState("");
  const [about, setAbout] = useState("");
  const ready = NAME.test(name) && about.trim() !== "";
  return (
    <form
      className="flex flex-wrap items-end gap-3 border-b px-5 py-4"
      onSubmit={(event) => {
        event.preventDefault();
        if (!ready) {
          return;
        }
        void change(newNamedKey(noun), async (api) => {
          await api.createHolding({ kind: noun, name }, about.trim());
          // Keeps what was typed for the next one while this one was being added.
          setName((now) => (now === name ? "" : now));
          setAbout((now) => (now === about ? "" : now));
        });
      }}
    >
      <label className="flex w-44 flex-col gap-1.5 text-label font-medium">
        New {noun}
        <Input
          className="h-8"
          placeholder={noun === "group" ? "brand" : "wholesale"}
          value={name}
          onChange={(event) => {
            setName(event.target.value.toLowerCase());
          }}
        />
      </label>
      <label className="flex min-w-56 flex-1 flex-col gap-1.5 text-label font-medium">
        {noun === "group" ? "What it is for" : "What it shows"}
        <Input
          className="h-8"
          maxLength={ABOUT_LIMIT}
          aria-label={noun === "group" ? "What the new group is for" : "What the new scope shows"}
          value={about}
          onChange={(event) => {
            setAbout(event.target.value);
          }}
        />
      </label>
      <Button type="submit" size="sm" disabled={busy || !ready}>
        Add {noun}
      </Button>
    </form>
  );
}
