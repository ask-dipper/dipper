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
import { useAccessChanges, type Change } from "./access-changes.ts";
import { Problem } from "../../components/problem.tsx";
import { Tag } from "../../components/tag.tsx";
import { PanelHeader, Section } from "./parts.tsx";
import { NamedMenu, type NamedMenuProps } from "./named-menu.tsx";
import { NAME, PickMany } from "./pick-many.tsx";

export function GroupsSection({ api }: { readonly api: PeopleCommands }): ReactNode {
  const { load, problem, change, busy, reload } = useAccessChanges(api);
  return (
    <div className="flex flex-col gap-5">
      <PanelHeader
        title="Groups and scopes"
        intro="A group opens the apps and hubs shared with it. A scope shows sensitive values inside them, and never opens an app. A group can carry scopes, so everyone in it holds them."
      />
      <Problem text={problem} />
      <Loaded load={load}>
        {(access) => (
          <>
            <Section title="Groups">
              <NewNamed noun="group" change={change} busy={busy(newNamedKey("group"))} />
              <Groups access={access} change={change} moves={{ api, onChanged: reload }} />
            </Section>
            <Section title="Scopes">
              <NewNamed noun="scope" change={change} busy={busy(newNamedKey("scope"))} />
              <Scopes access={access} change={change} moves={{ api, onChanged: reload }} />
            </Section>
          </>
        )}
      </Loaded>
    </div>
  );
}

interface GroupsProps {
  readonly access: AccessList;
  readonly change: Change;
  /** What renaming and removing a group or a scope run, and what they call once done. */
  readonly moves: Pick<NamedMenuProps, "api" | "onChanged">;
}

function Groups({ access, change, moves }: GroupsProps): ReactNode {
  if (access.groups.length === 0) {
    return <p className="px-5 py-6 text-[13.5px] text-fg-3">There are no groups yet.</p>;
  }
  return (
    <ul aria-label="Every group" className="divide-y">
      {access.groups.map((group) => (
        <GroupEntry key={group.name} group={group} access={access} change={change} moves={moves} />
      ))}
    </ul>
  );
}

function GroupEntry({ group, access, change, moves }: GroupsProps & { group: GroupMembers }) {
  const { name } = group;
  const menu = group.builtIn ? undefined : (
    <NamedMenu
      {...moves}
      named={{ kind: "group", name }}
      holders={group.people.length}
      taken={takenIn(access)}
    />
  );
  return (
    <Entry name={name} note={counted(group.people.length, "person", "people")} menu={menu}>
      <About named={{ kind: "group", name }} text={group.description} change={change} />
      <Line label="People">
        <Tags names={group.people} none="Nobody yet" />
      </Line>
      <Line label="Scopes">
        <div className="w-full max-w-sm">
          <PickMany
            label={`Scopes ${name} carries`}
            recipient={{ kind: "scope", group: name }}
            options={access.scopes}
            held={group.scopes}
            disabled={false}
            change={change}
          />
        </div>
      </Line>
    </Entry>
  );
}

const takenIn = (access: AccessList): string[] =>
  [...access.groups, ...access.scopes].map((named) => named.name);

/** How many people hold the scope, directly or through a group that carries it. */
function holdersOf(scope: ScopeMembers, access: AccessList): number {
  const through = access.groups.filter(({ name }) => scope.groups.includes(name));
  return new Set([...scope.people, ...through.flatMap(({ people }) => people)]).size;
}

function Scopes({ access, change, moves }: GroupsProps): ReactNode {
  return (
    <ul aria-label="Every scope" className="divide-y">
      {access.scopes.map((scope) => (
        <Entry
          key={scope.name}
          name={scope.name}
          note={scope.builtIn ? "Built in" : undefined}
          menu={
            scope.builtIn ? undefined : (
              <NamedMenu
                {...moves}
                named={{ kind: "scope", name: scope.name }}
                holders={holdersOf(scope, access)}
                taken={takenIn(access)}
              />
            )
          }
        >
          <About
            named={{ kind: "scope", name: scope.name }}
            text={scope.description}
            change={change}
          />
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

/** One group or scope: its name on the left, and what it says and who has it on the right. */
function Entry({
  name,
  note,
  menu,
  children,
}: {
  readonly name: string;
  readonly note: string | undefined;
  /** The entry's "⋯" menu, on the right, or undefined when it has none. */
  readonly menu: ReactNode;
  readonly children: ReactNode;
}): ReactNode {
  return (
    <li
      aria-label={name}
      className="grid grid-cols-[minmax(0,1fr)_2rem] gap-x-3 gap-y-3 px-5 py-4 md:grid-cols-[160px_minmax(0,1fr)_2rem] md:gap-x-6"
    >
      <span className="flex flex-col gap-0.5 md:pt-1">
        <span className="text-[14px] font-semibold text-foreground">{name}</span>
        {note === undefined ? null : <span className="text-[12px] text-fg-3">{note}</span>}
      </span>
      <div className="col-start-1 row-start-2 flex min-w-0 flex-col gap-3 md:col-start-2 md:row-start-1">
        {children}
      </div>
      <div className="col-start-2 row-start-1 md:col-start-3">{menu}</div>
    </li>
  );
}

/** A quiet label before what it names, such as the people in a group. */
function Line({ label, children }: { readonly label: string; readonly children: ReactNode }) {
  return (
    <div className="flex flex-col gap-1.5 sm:flex-row sm:items-start sm:gap-4">
      <span className="shrink-0 text-[12px] font-medium text-fg-3 sm:w-16 sm:pt-1">{label}</span>
      <div className="flex min-w-0 flex-1">{children}</div>
    </div>
  );
}

function Tags({ names, none }: { readonly names: readonly string[]; readonly none: string }) {
  if (names.length === 0) {
    return <span className="pt-0.5 text-[13px] text-fg-3">{none}</span>;
  }
  return (
    <ul className="flex flex-wrap gap-1.5">
      {names.map((name) => (
        <li key={name}>
          <Tag>{name}</Tag>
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
          setName("");
          setAbout("");
        });
      }}
    >
      <label className="flex w-44 flex-col gap-1.5 text-[13px] font-medium">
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
      <label className="flex min-w-56 flex-1 flex-col gap-1.5 text-[13px] font-medium">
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
