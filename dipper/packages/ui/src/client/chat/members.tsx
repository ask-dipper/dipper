// Who is in a chat, in its header (concept/chat.md#shared-chats): the owner invites and removes
// people, and anyone else can leave.
import { isRoutineKey, type ChatPerson, type Sharing } from "@dipper/core/browser";
import { UserPlusIcon } from "lucide-react";
import { lazy, Suspense, useState, type ReactNode } from "react";
import { Button } from "../../vendor/shadcn/button.tsx";
import { Popover, PopoverContent, PopoverTrigger } from "../../vendor/shadcn/popover.tsx";
import { ActionDialog } from "../components/action-dialog.tsx";
import { Avatar } from "../components/avatar.tsx";
import { SearchBox } from "../components/search-box.tsx";
import type { ChatController } from "./chat-controller.ts";
import { fullName, peopleNow, runsIt, shortName } from "./sharing.ts";

const InviteDialog = lazy(async () => ({
  default: (await import("./invite.tsx")).InviteDialog,
}));

/** How many people fit before the list gets a search field. */
const SCAN = 7;
/** How many faces the header shows before a count. */
const FACES = 3;

function Faces({ people }: { readonly people: readonly ChatPerson[] }): ReactNode {
  const shown = people.length > FACES ? people.slice(0, FACES - 1) : people;
  return (
    <span className="flex items-center gap-0.5">
      {shown.map(({ email, name }) => (
        <Avatar key={email} email={email} name={name} size={24} />
      ))}
      {shown.length === people.length ? null : (
        <span className="pl-1 text-label tabular-nums">+{people.length - shown.length}</span>
      )}
    </span>
  );
}

interface MemberProps {
  readonly person: ChatPerson;
  readonly you: string;
  /** Asks to remove them. Left out for people who can't. */
  readonly onRemove: (() => void) | undefined;
}

function MemberRow({ person, you, onRemove }: MemberProps): ReactNode {
  const { email, name, owner, keeps } = person;
  const under = isRoutineKey(email)
    ? ["The workspace’s routine"]
    : [
        ...(owner === true ? ["Owner"] : []),
        ...(keeps === true ? ["Looks after it"] : []),
        ...(email === you ? ["You"] : []),
        ...(name === undefined ? [] : [email]),
      ];
  return (
    <li className="flex items-center gap-2.5 px-2 py-1.5">
      <Avatar email={email} name={name} size={28} />
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="truncate text-label font-medium">{fullName(person)}</span>
        <span className="truncate text-caption text-fg-3">{under.join(" · ")}</span>
      </span>
      {onRemove === undefined ? null : (
        <Button
          size="xs"
          variant="ghost"
          aria-label={`Remove ${fullName(person)}`}
          onClick={onRemove}
        >
          Remove
        </Button>
      )}
    </li>
  );
}

function MemberList({
  people,
  you,
  isOwner,
  onRemove,
}: {
  readonly people: readonly ChatPerson[];
  readonly you: string;
  readonly isOwner: boolean;
  readonly onRemove: (person: ChatPerson) => void;
}): ReactNode {
  const [words, setWords] = useState("");
  const wanted = words.trim().toLowerCase();
  const found = people.filter((person) =>
    `${fullName(person)} ${person.email}`.toLowerCase().includes(wanted),
  );
  return (
    <>
      <p className="px-2 pt-1 text-label font-semibold">
        {people.length === 1 ? "Only you" : `${String(people.length)} people`}
      </p>
      {people.length > SCAN ? (
        <SearchBox label="Find in this chat" words={words} onWords={setWords} className="mx-1" />
      ) : null}
      <ul aria-label="People in this chat" className="max-h-72 overflow-y-auto">
        {found.map((person) => (
          <MemberRow
            key={person.email}
            person={person}
            you={you}
            onRemove={
              isOwner && person.owner !== true && person.keeps !== true
                ? () => {
                    onRemove(person);
                  }
                : undefined
            }
          />
        ))}
      </ul>
      {found.length === 0 ? (
        <p className="px-2 py-1.5 text-label text-fg-2">No one here matches.</p>
      ) : null}
    </>
  );
}

function RemovePersonDialog({
  chat,
  conversation,
  person,
  onClose,
}: {
  readonly chat: ChatController;
  readonly conversation: string;
  readonly person: ChatPerson;
  readonly onClose: () => void;
}): ReactNode {
  const name = shortName(person, chat.view.sharing?.people ?? []);
  return (
    <ActionDialog
      title={`Remove ${fullName(person)} from this chat?`}
      description={`${name} can’t open it from now on, and what they asked for stops. It can’t undo what they already saw.`}
      submit={{ label: `Remove ${name}`, busy: "Removing…" }}
      destructive
      onSubmit={async () => chat.removePerson(conversation, person.email)}
      onClose={onClose}
    />
  );
}

type Asking =
  { readonly kind: "invite" } | { readonly kind: "remove"; readonly person: ChatPerson };

interface MembersProps {
  readonly chat: ChatController;
  readonly onLeave: (id: string) => void;
}

/** Who is in the chat, or Share for one that has only its owner. */
export function Members({ chat, onLeave }: MembersProps): ReactNode {
  const { current, sharingOn } = chat;
  const { sharing, closed } = chat.view;
  const [asking, setAsking] = useState<Asking>();
  const shared = sharing !== undefined && peopleNow(sharing).length > 1;
  if (current === undefined || closed === true || (!sharingOn && !shared)) {
    return null;
  }
  return (
    <>
      {shared ? (
        <MembersMenu
          {...{ sharing, sharingOn }}
          onAsk={setAsking}
          onLeave={() => {
            onLeave(current);
          }}
        />
      ) : (
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label="Share chat"
          title="Share this chat"
          onClick={() => {
            setAsking({ kind: "invite" });
          }}
        >
          <UserPlusIcon />
        </Button>
      )}
      <Asked
        {...{ chat, asking }}
        conversation={current}
        onClose={() => {
          setAsking(undefined);
        }}
      />
    </>
  );
}

function FacesButton({ people }: { readonly people: readonly ChatPerson[] }): ReactNode {
  return (
    <PopoverTrigger asChild>
      <Button
        variant="ghost"
        size="sm"
        aria-label={`${String(people.length)} people in this chat`}
        title="People in this chat"
      >
        <Faces people={people} />
      </Button>
    </PopoverTrigger>
  );
}

interface MembersMenuProps {
  readonly sharing: Sharing;
  readonly sharingOn: boolean;
  readonly onAsk: (asking: Asking) => void;
  readonly onLeave: () => void;
}

/** The faces of the people in the chat, over the list of them. */
function MembersMenu({ sharing, sharingOn, onAsk, onLeave }: MembersMenuProps): ReactNode {
  const [open, setOpen] = useState(false);
  // What it opens takes focus next, not the button behind it.
  const [leaving, setLeaving] = useState(false);
  const people = peopleNow(sharing);
  const isOwner = runsIt(sharing);
  const close = (then: () => void) => () => {
    setLeaving(true);
    setOpen(false);
    then();
  };
  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setLeaving(false);
        setOpen(next);
      }}
    >
      <FacesButton people={people} />
      <PopoverContent
        align="end"
        className="flex w-80 flex-col gap-1 p-2"
        onCloseAutoFocus={(event) => {
          if (leaving) {
            event.preventDefault();
          }
        }}
      >
        <MemberList
          {...{ people, isOwner }}
          you={sharing.you}
          onRemove={(person) => {
            close(() => {
              onAsk({ kind: "remove", person });
            })();
          }}
        />
        {isOwner ? (
          <OwnerFooter
            sharingOn={sharingOn}
            onInvite={close(() => {
              onAsk({ kind: "invite" });
            })}
          />
        ) : (
          <Button size="sm" variant="ghost" className="justify-start" onClick={close(onLeave)}>
            Leave chat…
          </Button>
        )}
      </PopoverContent>
    </Popover>
  );
}

function OwnerFooter({
  sharingOn,
  onInvite,
}: {
  readonly sharingOn: boolean;
  readonly onInvite: () => void;
}): ReactNode {
  return sharingOn ? (
    <Button size="sm" variant="ghost" className="justify-start" onClick={onInvite}>
      <UserPlusIcon /> Invite people
    </Button>
  ) : (
    <p className="px-2 py-1.5 text-caption text-fg-2">
      An admin turned off shared chats. Only you can open this one.
    </p>
  );
}

function Asked({
  chat,
  conversation,
  asking,
  onClose,
}: {
  readonly chat: ChatController;
  readonly conversation: string;
  readonly asking: Asking | undefined;
  readonly onClose: () => void;
}): ReactNode {
  if (asking === undefined) {
    return null;
  }
  return asking.kind === "remove" ? (
    <RemovePersonDialog {...{ chat, conversation, onClose }} person={asking.person} />
  ) : (
    <Suspense>
      <InviteDialog {...{ chat, conversation, onClose }} />
    </Suspense>
  );
}
