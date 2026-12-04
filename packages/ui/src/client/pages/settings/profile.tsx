// Profile (concept/settings.md, "Your account"): the person's name, email, and avatar, and,
// read-only, their role and groups with the admins who can change them. Only someone who signed
// in renames themselves. The email comes from sign-in, and the picture from Google.
import { useCallback, useState, type ReactNode } from "react";
import { Button } from "../../../vendor/shadcn/button.tsx";
import { Input } from "../../../vendor/shadcn/input.tsx";
import type { Api, Session } from "../../api.ts";
import { Avatar } from "../../components/avatar.tsx";
import { Loaded } from "../../states/loaded.tsx";
import { useAction } from "../../data/action.ts";
import { useLoad } from "../../data/load.ts";
import { ROLE_NAMES } from "../../data/person.ts";
import { useSessionUpdate } from "../../data/session.tsx";
import { Problem } from "../../components/problem.tsx";
import { Tag } from "../../components/tag.tsx";
import { PanelHeader, Row, Rows, Section } from "./parts.tsx";

export type ProfileApi = Pick<Api, "session" | "updateName">;

/** Better Auth keeps any length. This keeps a name to what fits a page. */
const NAME_LIMIT = 80;
/** How many admins "can change them" names before it counts the rest. */
const ADMINS_SHOWN = 3;

/**
 * The profile, read anew each time the page opens, so a name saved earlier shows. A saved name
 * also goes to the session the top bar draws from (data/session.tsx).
 */
export function ProfileSection({ api }: { readonly api: ProfileApi }): ReactNode {
  const load = useLoad(useCallback(async () => api.session(), [api]));
  const [saved, setSaved] = useState<Session>();
  const updateSession = useSessionUpdate();
  return (
    <div className="flex flex-col gap-5">
      <PanelHeader
        title="Profile"
        intro="Your name and how Dipper knows you. Your role and groups are set by an admin."
      />
      <Loaded load={load}>
        {(session) => (
          <Profile
            session={saved ?? session}
            api={api}
            onSaved={(next) => {
              setSaved(next);
              updateSession(next);
            }}
          />
        )}
      </Loaded>
    </div>
  );
}

interface ProfileProps {
  readonly session: Session;
  readonly api: ProfileApi;
  /** Receives the session the server sends once the name is saved. */
  readonly onSaved: (session: Session) => void;
}

function Profile({ session, api, onSaved }: ProfileProps): ReactNode {
  return (
    <Section title="You">
      <Rows>
        <NameRow session={session} api={api} onSaved={onSaved} />
        <Row label="Email" hint="From your sign-in. It can’t be changed here.">
          <span className="min-w-0 break-all text-foreground">{session.current}</span>
        </Row>
        <AccessRow session={session} />
      </Rows>
    </Section>
  );
}

function NameRow({ session, api, onSaved }: ProfileProps): ReactNode {
  const { current, name, image } = session;
  const [editing, setEditing] = useState(false);
  // With the local picker on, the page may show a picked person, whose name isn't the signed-in
  // person's to change.
  const editable = session.signedIn && !session.picked;
  return (
    <Row label="Name" hint={image === undefined ? undefined : "Picture from your Google account"}>
      <Avatar email={current} name={name} image={image} label={name ?? current ?? ""} size={40} />
      {editing ? (
        <NameForm
          name={name ?? ""}
          api={api}
          onDone={(next) => {
            setEditing(false);
            if (next !== undefined) {
              onSaved(next);
            }
          }}
        />
      ) : (
        <ShownName
          name={name}
          editable={editable}
          onEdit={() => {
            setEditing(true);
          }}
        />
      )}
    </Row>
  );
}

interface ShownNameProps {
  readonly name: string | undefined;
  readonly editable: boolean;
  readonly onEdit: () => void;
}

function ShownName({ name, editable, onEdit }: ShownNameProps): ReactNode {
  return (
    <>
      <span className="flex min-w-0 flex-1 flex-col">
        {name === undefined ? (
          <span className="text-fg-3">No name yet</span>
        ) : (
          <span className="break-words text-foreground">{name}</span>
        )}
        {editable ? null : (
          <span className="text-[12px] text-fg-3">
            Viewing as this person on this machine, so the name can’t be changed here.
          </span>
        )}
      </span>
      {editable ? (
        <Button size="sm" variant="outline" onClick={onEdit}>
          {name === undefined ? "Add name" : "Edit name"}
        </Button>
      ) : null}
    </>
  );
}

interface NameFormProps {
  readonly name: string;
  readonly api: ProfileApi;
  /** Receives the new session once saved, or nothing when the person cancels. */
  readonly onDone: (session?: Session) => void;
}

function NameForm({ name, api, onDone }: NameFormProps): ReactNode {
  const [draft, setDraft] = useState(name);
  const { busy, problem, run } = useAction();
  const save = (): void => {
    run(async () => {
      await api.updateName(draft.trim());
      onDone(await api.session());
    });
  };
  return (
    <form
      className="flex min-w-0 flex-1 flex-col gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        save();
      }}
    >
      <div className="flex flex-wrap items-center gap-2">
        <Input
          aria-label="Name"
          value={draft}
          maxLength={NAME_LIMIT}
          autoFocus
          className="h-8 max-w-xs flex-1"
          onChange={(event) => {
            setDraft(event.target.value);
          }}
          onKeyDown={(event) => {
            if (event.key === "Escape") {
              onDone();
            }
          }}
        />
        <Button type="submit" size="sm" disabled={busy || draft.trim() === ""}>
          Save
        </Button>
        <Button
          type="button"
          size="sm"
          variant="ghost"
          onClick={() => {
            onDone();
          }}
        >
          Cancel
        </Button>
      </div>
      <Problem text={problem} />
    </form>
  );
}

function AccessRow({ session }: { readonly session: Session }): ReactNode {
  const { role, groups, admins, admin } = session;
  return (
    <Row label="Role and groups" hint="Groups decide which data, apps, and hubs you see.">
      <span className="flex flex-col gap-2">
        <ul aria-label="Role and groups" className="flex flex-wrap gap-1.5">
          {role === null ? null : (
            <li>
              <Tag tone="accent">{ROLE_NAMES[role]}</Tag>
            </li>
          )}
          {admin ? (
            <li>
              <Tag tone="accent">Admin</Tag>
            </li>
          ) : null}
          {groups.map((group) => (
            <li key={group}>
              <Tag>{group}</Tag>
            </li>
          ))}
        </ul>
        <span className="text-[12.5px] text-fg-3">
          {admin
            ? "You’re an admin. Use People to change roles and group membership."
            : whoCanChange(admins)}
        </span>
      </span>
    </Row>
  );
}

/** "maya@acme.com, an admin, can change them.", naming the first few admins and counting the rest. */
function whoCanChange(admins: readonly string[]): string {
  const [first, second] = admins;
  if (first === undefined) {
    return "Only an admin can change them.";
  }
  if (second === undefined) {
    return `${first}, an admin, can change them.`;
  }
  if (admins.length === 2) {
    return `${first} or ${second}, admins, can change them.`;
  }
  const shown = admins.slice(0, ADMINS_SHOWN);
  const more = admins.length - shown.length;
  return more === 0
    ? `${shown.slice(0, -1).join(", ")}, or ${shown.at(-1) ?? ""}, admins, can change them.`
    : `${shown.join(", ")}, or ${String(more)} more admins can change them.`;
}
