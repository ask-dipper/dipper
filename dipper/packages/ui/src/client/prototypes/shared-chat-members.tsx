// PROTOTYPE for issue 1169, never shipped: who is in a shared chat, and inviting more people, in a
// workspace too big to list.
import { CheckIcon, UserPlusIcon, UsersIcon, XIcon } from "lucide-react";
import { useState, type ReactNode } from "react";
import { Button } from "../../vendor/shadcn/button.tsx";
import {
  Command,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "../../vendor/shadcn/command.tsx";
import { Popover, PopoverContent, PopoverTrigger } from "../../vendor/shadcn/popover.tsx";
import { ActionDialog } from "../components/action-dialog.tsx";
import { Avatar } from "../components/avatar.tsx";
import { SearchBox } from "../components/search-box.tsx";
import { isShared, type Action, type SharedChatState } from "./shared-chat-model.ts";
import {
  EVERYONE,
  findPeople,
  firstName,
  inTeam,
  namesOf,
  OWNER,
  personOf,
  TEAMS,
  type PersonId,
} from "./shared-chat-people.ts";

export interface PartProps {
  readonly state: SharedChatState;
  readonly act: (action: Action) => void;
}

export function PersonAvatar({
  id,
  size,
}: {
  readonly id: PersonId;
  readonly size: number;
}): ReactNode {
  const { email, name } = personOf(id);
  return <Avatar email={email} name={name} size={size} />;
}

function PersonWords({ id, under }: { readonly id: PersonId; readonly under: string }): ReactNode {
  return (
    <span className="flex min-w-0 flex-1 flex-col">
      <span className="truncate text-label font-medium">{personOf(id).name}</span>
      <span className="truncate text-caption text-fg-3">{under}</span>
    </span>
  );
}

/** The people picked so far, each with a way to drop them. */
function Picked({
  people,
  onDrop,
}: {
  readonly people: readonly PersonId[];
  readonly onDrop: (id: PersonId) => void;
}): ReactNode {
  return people.length === 0 ? null : (
    <ul aria-label="People to invite" className="flex max-h-24 flex-wrap gap-1.5 overflow-y-auto">
      {people.map((id) => (
        <li
          key={id}
          className="flex items-center gap-1 rounded-full bg-selected py-0.5 pr-1 pl-2.5 text-caption"
        >
          {personOf(id).name}
          <button
            type="button"
            aria-label={`Don’t invite ${personOf(id).name}`}
            className="flex size-5 items-center justify-center rounded-full text-fg-3 hover:bg-hover hover:text-foreground"
            onClick={() => {
              onDrop(id);
            }}
          >
            <XIcon aria-hidden className="size-3" />
          </button>
        </li>
      ))}
    </ul>
  );
}

interface PickerProps {
  readonly state: SharedChatState;
  readonly picked: readonly PersonId[];
  readonly onPick: (people: readonly PersonId[]) => void;
}

function TeamItem({
  team,
  people,
  picked,
  onPick,
}: Omit<PickerProps, "state"> & {
  readonly team: string;
  readonly people: readonly PersonId[];
}): ReactNode {
  const all = people.every((id) => picked.includes(id));
  return (
    <CommandItem
      value={`team ${team}`}
      onSelect={() => {
        const others = picked.filter((id) => !people.includes(id));
        onPick(all ? others : [...others, ...people]);
      }}
    >
      <span className="flex size-7 items-center justify-center rounded-full bg-sunken">
        <UsersIcon aria-hidden />
      </span>
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="text-label font-medium">Everyone in {team}</span>
        <span className="text-caption text-fg-3">
          {people.length === 1 ? "1 person" : `${String(people.length)} people`} to add
        </span>
      </span>
      {all ? <CheckIcon aria-label="Picked" /> : null}
    </CommandItem>
  );
}

function Picker({ state, picked, onPick }: PickerProps): ReactNode {
  const [words, setWords] = useState("");
  const outside = EVERYONE.map(({ id }) => id).filter(
    (id) => id !== OWNER && !state.invited.includes(id),
  );
  const people = findPeople(words, outside);
  const teams = TEAMS.filter((team) => team.toLowerCase().includes(words.trim().toLowerCase()))
    .map((team) => ({ team, people: inTeam(team).filter((id) => outside.includes(id)) }))
    .filter((team) => team.people.length > 0);
  const teamRows =
    teams.length === 0 ? null : (
      <CommandGroup heading="Teams">
        {teams.map((team) => (
          <TeamItem key={team.team} {...{ picked, onPick }} {...team} />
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
            No one at Acme matches “{words}”. An admin can add people to the workspace.
          </p>
        ) : null}
        {/* A team someone typed comes before its people. */}
        {words === "" ? null : teamRows}
        {people.length === 0 ? null : (
          <CommandGroup heading="People">
            {people.slice(0, words === "" ? 3 : undefined).map((id) => {
              const on = picked.includes(id);
              return (
                <CommandItem
                  key={id}
                  value={id}
                  onSelect={() => {
                    onPick(on ? picked.filter((each) => each !== id) : [...picked, id]);
                    setWords("");
                  }}
                >
                  <PersonAvatar id={id} size={28} />
                  <PersonWords id={id} under={`${personOf(id).team} · ${personOf(id).email}`} />
                  {on ? <CheckIcon aria-label="Picked" /> : null}
                </CommandItem>
              );
            })}
          </CommandGroup>
        )}
        {words === "" ? teamRows : null}
      </CommandList>
    </Command>
  );
}

function InviteDialog({
  state,
  act,
  onClose,
}: PartProps & { readonly onClose: () => void }): ReactNode {
  const [picked, setPicked] = useState<readonly PersonId[]>([]);
  const [only] = picked;
  const many = picked.length > 1;
  const button =
    only === undefined
      ? "Invite"
      : many
        ? `Invite ${String(picked.length)} people`
        : `Invite ${firstName(only)}`;
  return (
    <ActionDialog
      title="Invite people to this chat"
      description="They can read all of it and ask questions with their own access, not yours."
      submit={{ label: button, busy: "Inviting…" }}
      disabled={picked.length === 0}
      onSubmit={() => {
        act({ type: "invite", people: picked });
      }}
      onClose={onClose}
    >
      <Picker {...{ state, picked }} onPick={setPicked} />
      <Picked
        people={picked}
        onDrop={(id) => {
          setPicked(picked.filter((each) => each !== id));
        }}
      />
      {picked.length === 0 ? null : (
        <div className="flex flex-col gap-1 text-label">
          <p>
            <span className="font-semibold">{namesOf(picked)}</span> will see everything in this
            chat, past and future, including numbers and personal data they can’t normally see.
            You’re responsible for what you share.
          </p>
          <p className="text-caption text-fg-2">
            {many ? "Anyone who joins their teams later isn’t added. " : ""}
            {state.everShared ? "" : "Auto approvals turn off for this chat."}
          </p>
        </div>
      )}
    </ActionDialog>
  );
}

const underName = (state: SharedChatState, id: PersonId): string =>
  id === OWNER ? (state.ownerGone ? "Left the workspace" : "Owner") : personOf(id).team;

function MemberRow({ state, act, id }: PartProps & { readonly id: PersonId }): ReactNode {
  const words = `${underName(state, id)}${id === state.viewer ? " · You" : ""}`;
  return (
    <li className="flex items-center gap-2.5 px-2 py-1.5">
      <PersonAvatar id={id} size={28} />
      <PersonWords id={id} under={words} />
      {state.viewer === OWNER && id !== OWNER ? (
        <Button
          size="xs"
          variant="ghost"
          aria-label={`Remove ${personOf(id).name}`}
          onClick={() => {
            act({ type: "remove", person: id });
          }}
        >
          Remove
        </Button>
      ) : null}
    </li>
  );
}

function MembersFooter({
  state,
  act,
  onInvite,
}: PartProps & { readonly onInvite: () => void }): ReactNode {
  if (state.viewer !== OWNER) {
    return (
      <Button
        size="sm"
        variant="ghost"
        className="justify-start"
        onClick={() => {
          act({ type: "leave" });
        }}
      >
        Leave chat
      </Button>
    );
  }
  if (!state.sharingOn) {
    return (
      <p className="px-2 py-1.5 text-caption text-fg-2">
        An admin turned off shared chats. Only you can open this one.
      </p>
    );
  }
  return state.invited.length === EVERYONE.length - 1 ? null : (
    <Button size="sm" variant="ghost" className="justify-start" onClick={onInvite}>
      <UserPlusIcon /> Invite people
    </Button>
  );
}

/** How many people fit before the list gets a search field. */
const SCAN = 7;
/** How many faces the header shows before a count. */
const FACES = 3;

function Faces({ people }: { readonly people: readonly PersonId[] }): ReactNode {
  const shown = people.length > FACES ? people.slice(0, FACES - 1) : people;
  return (
    <span className="flex items-center gap-0.5">
      {shown.map((id) => (
        <PersonAvatar key={id} id={id} size={24} />
      ))}
      {shown.length === people.length ? null : (
        <span className="pl-1 text-label tabular-nums">+{people.length - shown.length}</span>
      )}
    </span>
  );
}

function MemberList({
  state,
  act,
  people,
}: PartProps & { readonly people: readonly PersonId[] }): ReactNode {
  const [words, setWords] = useState("");
  const found = findPeople(words, people);
  return (
    <>
      <p className="px-2 pt-1 text-label font-semibold">
        {people.length === 1 ? "Only you" : `${String(people.length)} people`}
      </p>
      {people.length > SCAN ? (
        <SearchBox label="Find in this chat" words={words} onWords={setWords} className="mx-1" />
      ) : null}
      <ul aria-label="People in this chat" className="max-h-72 overflow-y-auto">
        {found.map((id) => (
          <MemberRow key={id} {...{ state, act, id }} />
        ))}
      </ul>
      {found.length === 0 ? (
        <p className="px-2 py-1.5 text-label text-fg-2">No one here matches.</p>
      ) : null}
    </>
  );
}

export function Members({ state, act }: PartProps): ReactNode {
  const [open, setOpen] = useState(false);
  const [inviting, setInviting] = useState(false);
  const people: readonly PersonId[] = [OWNER, ...state.invited];
  const shared = isShared(state);
  return (
    <>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <Button
            variant="ghost"
            size="sm"
            aria-label={shared ? `${String(people.length)} people in this chat` : "Share"}
            title={shared ? "People in this chat" : "Share this chat"}
          >
            {shared ? <Faces people={people} /> : <UserPlusIcon />}
          </Button>
        </PopoverTrigger>
        <PopoverContent
          align="end"
          className="flex w-80 flex-col gap-1 p-2"
          onCloseAutoFocus={(event) => {
            // The invite dialog's search field takes focus, not the button behind it.
            if (inviting) {
              event.preventDefault();
            }
          }}
        >
          <MemberList {...{ state, act, people }} />
          <MembersFooter
            {...{ state, act }}
            onInvite={() => {
              setOpen(false);
              setInviting(true);
            }}
          />
        </PopoverContent>
      </Popover>
      {inviting ? (
        <InviteDialog
          {...{ state, act }}
          onClose={() => {
            setInviting(false);
          }}
        />
      ) : null}
    </>
  );
}
