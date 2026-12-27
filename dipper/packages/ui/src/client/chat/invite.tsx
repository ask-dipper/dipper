// Inviting coworkers into a chat (concept/chat.md#shared-chats): a search over the workspace's
// people and teams, and what the ones picked will see.
import type { Coworker } from "@dipper/core/browser";
import { CheckIcon, UsersIcon, XIcon } from "lucide-react";
import { useCallback, useState, type ReactNode } from "react";
import {
  Command,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "../../vendor/shadcn/command.tsx";
import { ActionDialog } from "../components/action-dialog.tsx";
import { Avatar } from "../components/avatar.tsx";
import { useLoad } from "../data/load.ts";
import { Problem } from "../states/problem.tsx";
import { LoadingLine } from "../states/skeleton.tsx";
import type { ChatController } from "./chat-controller.ts";
import { fullName, namesOf, peopleNow, shortName } from "./sharing.ts";

/** The most people a chat holds, its owner included, as the server has it. */
const MOST_PEOPLE = 20;
/** How many people show before anything is typed, leaving room for the teams. */
const FIRST = 3;

const wordsOf = (text: string): string[] => text.toLowerCase().split(/\s+/u).filter(Boolean);

/** The people whose name, email or team has every word typed. */
function findPeople(words: string, among: readonly Coworker[]): readonly Coworker[] {
  const parts = wordsOf(words);
  return among.filter(({ email, name = "", teams }) => {
    const text = `${name} ${email} ${teams.join(" ")}`.toLowerCase();
    return parts.every((part) => text.includes(part));
  });
}

interface Team {
  readonly name: string;
  readonly people: readonly Coworker[];
}

/** The teams that match, each with those of its people who aren't in the chat. */
function findTeams(words: string, among: readonly Coworker[]): readonly Team[] {
  const parts = wordsOf(words);
  return [...new Set(among.flatMap(({ teams }) => teams))]
    .filter((name) => parts.every((part) => name.toLowerCase().includes(part)))
    .toSorted((a, b) => a.localeCompare(b))
    .map((name) => ({ name, people: among.filter(({ teams }) => teams.includes(name)) }));
}

interface PickedProps {
  readonly picked: readonly Coworker[];
  readonly onPick: (people: readonly Coworker[]) => void;
}

const has = (picked: readonly Coworker[], { email }: Coworker): boolean =>
  picked.some((each) => each.email === email);

/** The people picked so far, each with a way to drop them. */
function Picked({ picked, onPick }: PickedProps): ReactNode {
  return picked.length === 0 ? null : (
    <ul aria-label="People to invite" className="flex max-h-24 flex-wrap gap-1.5 overflow-y-auto">
      {picked.map((person) => (
        <li
          key={person.email}
          className="flex max-w-full items-center gap-1 rounded-full bg-selected py-0.5 pr-1 pl-2.5 text-caption"
        >
          <span className="truncate">{fullName(person)}</span>
          <button
            type="button"
            aria-label={`Don’t invite ${fullName(person)}`}
            className="flex size-5 shrink-0 items-center justify-center rounded-full text-fg-3 hover:bg-hover hover:text-foreground"
            onClick={() => {
              onPick(picked.filter((each) => each !== person));
            }}
          >
            <XIcon aria-hidden className="size-3" />
          </button>
        </li>
      ))}
    </ul>
  );
}

function TeamItem({
  team: { name, people },
  picked,
  onPick,
}: PickedProps & { readonly team: Team }): ReactNode {
  const all = people.every((person) => has(picked, person));
  return (
    <CommandItem
      value={`team ${name}`}
      onSelect={() => {
        const others = picked.filter((person) => !has(people, person));
        onPick(all ? others : [...others, ...people]);
      }}
    >
      <span className="flex size-7 items-center justify-center rounded-full bg-sunken">
        <UsersIcon aria-hidden />
      </span>
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="truncate text-label font-medium">Everyone in {name}</span>
        <span className="text-caption text-fg-3">
          {people.length === 1 ? "1 person" : `${String(people.length)} people`} to add
        </span>
      </span>
      {all ? <CheckIcon aria-label="Picked" /> : null}
    </CommandItem>
  );
}

function PersonItem({
  person,
  picked,
  onPick,
}: PickedProps & { readonly person: Coworker }): ReactNode {
  const { email, name, teams } = person;
  const on = has(picked, person);
  const under = [...teams, ...(name === undefined ? [] : [email])].join(" · ");
  return (
    <CommandItem
      value={email}
      onSelect={() => {
        onPick(on ? picked.filter((each) => each.email !== email) : [...picked, person]);
      }}
    >
      <Avatar email={email} name={name} size={28} />
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="truncate text-label font-medium">{fullName(person)}</span>
        <span className="truncate text-caption text-fg-3">{under}</span>
      </span>
      {on ? <CheckIcon aria-label="Picked" /> : null}
    </CommandItem>
  );
}

function Picker({
  among,
  picked,
  onPick,
}: PickedProps & { readonly among: readonly Coworker[] }): ReactNode {
  const [words, setWords] = useState("");
  const people = findPeople(words, among);
  const teams = findTeams(words, among);
  const fresh = words.trim() === "";
  const teamRows =
    teams.length === 0 ? null : (
      <CommandGroup heading="Teams">
        {teams.map((team) => (
          <TeamItem key={team.name} {...{ team, picked, onPick }} />
        ))}
      </CommandGroup>
    );
  return (
    <Command shouldFilter={false} label="Find people" className="h-auto rounded-control border">
      <CommandInput
        placeholder="Name, email or team"
        value={words}
        onValueChange={setWords}
        autoFocus
      />
      <CommandList className="h-60">
        {people.length + teams.length === 0 ? (
          <p className="p-3 text-label text-fg-2">
            {fresh
              ? "Everyone in the workspace is in this chat."
              : `No one here matches “${words}”. An admin can add people to the workspace.`}
          </p>
        ) : null}
        {/* A team someone typed comes before its people. */}
        {fresh ? null : teamRows}
        {people.length === 0 ? null : (
          <CommandGroup heading="People">
            {people.slice(0, fresh && teams.length > 0 ? FIRST : undefined).map((person) => (
              <PersonItem
                key={person.email}
                {...{ person, picked }}
                onPick={(next) => {
                  onPick(next);
                  setWords("");
                }}
              />
            ))}
          </CommandGroup>
        )}
        {fresh ? teamRows : null}
      </CommandList>
    </Command>
  );
}

function submitLabel(picked: readonly Coworker[]): string {
  const [only] = picked;
  if (only === undefined) {
    return "Invite";
  }
  return picked.length === 1
    ? `Invite ${shortName(only, picked)}`
    : `Invite ${String(picked.length)} people`;
}

/** What the people picked will see, which the owner agrees to by inviting them. */
function Notice({
  picked,
  first,
}: {
  readonly picked: readonly Coworker[];
  /** Whether the chat was never shared. */
  readonly first: boolean;
}): ReactNode {
  return picked.length === 0 ? null : (
    <div className="flex flex-col gap-1 text-label">
      <p>
        <span className="font-semibold">{namesOf(picked)}</span> will see everything in this chat,
        past and future, including numbers and personal data they can’t normally see. You’re
        responsible for what you share.
      </p>
      <p className="text-caption text-fg-2">
        {picked.length > 1 ? "Anyone who joins their teams later isn’t added. " : ""}
        {first ? "Dipper asks before each change in a shared chat." : ""}
      </p>
    </div>
  );
}

export function InviteDialog({
  chat,
  conversation,
  onClose,
}: {
  readonly chat: ChatController;
  readonly conversation: string;
  readonly onClose: () => void;
}): ReactNode {
  const [picked, setPicked] = useState<readonly Coworker[]>([]);
  const { people: readPeople } = chat;
  const listed = useLoad(useCallback(async () => readPeople(), [readPeople]));
  const { sharing } = chat.view;
  const inside = sharing === undefined ? [] : peopleNow(sharing).map(({ email }) => email);
  const size = Math.max(inside.length, 1) + picked.length;
  return (
    <ActionDialog
      title="Invite people to this chat"
      description="They can read all of it and ask questions with their own access, not yours."
      submit={{ label: submitLabel(picked), busy: "Inviting…" }}
      disabled={picked.length === 0 || size > MOST_PEOPLE}
      onSubmit={async () =>
        chat.invite(
          conversation,
          picked.map(({ email }) => email),
        )
      }
      onClose={onClose}
    >
      {listed.state === "loading" ? <LoadingLine /> : null}
      {listed.state === "failed" ? <Problem text={listed.message} /> : null}
      {listed.state === "loaded" ? (
        <Picker
          among={listed.value.filter(
            ({ email, you }) => you !== true && !inside.includes(email.toLowerCase()),
          )}
          picked={picked}
          onPick={setPicked}
        />
      ) : null}
      <Picked picked={picked} onPick={setPicked} />
      {size > MOST_PEOPLE ? (
        <Problem
          text={`A chat holds ${String(MOST_PEOPLE)} people at most, you included. This would make ${String(size)}.`}
        />
      ) : null}
      <Notice picked={picked} first={sharing === undefined} />
    </ActionDialog>
  );
}
