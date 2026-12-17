// The dialogs the app's "⋯" menu opens, by kind (concept/interface.md#app-and-hub-pages).
import { COLORS, type AccessResult, type Color, type GroupInfo } from "@dipper/core/browser";
import Type from "typebox";
import { run } from "../api.ts";
import { Link, navigate } from "../navigation/router.tsx";
import { reportWrote } from "../data/change-signal.ts";
import { objectPath } from "../context/notes-api.ts";
import { BanIcon } from "lucide-react";
import { RadioGroup as RadixRadioGroup } from "radix-ui";
import { useCallback, useId, useState, type ReactNode } from "react";
import { Checkbox } from "../../vendor/shadcn/checkbox.tsx";
import { Input } from "../../vendor/shadcn/input.tsx";
import { Label } from "../../vendor/shadcn/label.tsx";
import { RadioGroup, RadioGroupItem } from "../../vendor/shadcn/radio-group.tsx";
import { cn } from "../../vendor/shadcn/utils.ts";
import { ActionDialog } from "../components/action-dialog.tsx";
import { Icons } from "../components/icon-picker.tsx";
import { FILL, Tile } from "../components/look.tsx";
import { Problem } from "../states/problem.tsx";
import { useLoad, type Load } from "../data/load.ts";
import { Choice } from "../inputs/fields.tsx";
import { HistoryDialog } from "./history-dialog.tsx";
import type { DialogProps, MenuApi, MenuApp, MenuCallbacks } from "./types.ts";

/** The longest title app.set takes. */
const MAX_TITLE = 120;

const PICK =
  "flex items-center justify-center rounded-lg outline-none transition-colors focus-visible:ring-[3px] focus-visible:ring-ring";

const NOBODY = "";

type Visibility = "restricted" | "workspace";

/** An icon's or a color's name as a person reads it: "shopping-cart" is "Shopping cart". */
const nameOf = (name: string): string =>
  `${name.charAt(0).toUpperCase()}${name.slice(1)}`.replaceAll("-", " ");

function LockDialog({ app, api, callbacks, onClose, returnFocusTo }: DialogProps): ReactNode {
  return (
    <ActionDialog
      title={`Lock ${app.title}?`}
      description="Only its owner and admins can then edit and publish it. Other editors see it as viewers do."
      submit={{ label: "Lock", busy: "Locking…" }}
      onSubmit={async () => {
        callbacks.onChanged(await api.lockApp(app.id));
      }}
      onClose={onClose}
      returnFocusTo={returnFocusTo}
    />
  );
}

function UnlockDialog({ app, api, callbacks, onClose, returnFocusTo }: DialogProps): ReactNode {
  return (
    <ActionDialog
      title={`Unlock ${app.title}?`}
      description="Any editor who can see it can then edit and publish it again."
      submit={{ label: "Unlock", busy: "Unlocking…" }}
      onSubmit={async () => {
        callbacks.onChanged(await api.unlockApp(app.id));
      }}
      onClose={onClose}
      returnFocusTo={returnFocusTo}
    />
  );
}

function RemoveDialog({ app, onClose, returnFocusTo }: DialogProps): ReactNode {
  return (
    <ActionDialog
      title={`Delete ${app.title}?`}
      description="This removes the app and its exclusive notes. Notes referenced elsewhere move to standalone Context with the same access and a review flag. Git keeps the app file."
      submit={{ label: "Delete app", busy: "Deleting…" }}
      destructive
      onSubmit={async () => {
        await run(
          "app.remove",
          { app: app.id, confirm: true },
          Type.Object({ app: Type.String() }),
        );
        reportWrote();
        navigate("/apps");
      }}
      onClose={onClose}
      returnFocusTo={returnFocusTo}
    />
  );
}

function ArchiveDialog({ app, api, callbacks, onClose, returnFocusTo }: DialogProps): ReactNode {
  return (
    <ActionDialog
      title={`Archive ${app.title}?`}
      description="It disappears for everyone: from Apps, search, Home, and hubs. Nothing is deleted, and an editor can restore it."
      submit={{ label: "Archive", busy: "Archiving…" }}
      destructive
      onSubmit={async () => {
        callbacks.onArchived(await api.archiveApp(app.id));
      }}
      onClose={onClose}
      returnFocusTo={returnFocusTo}
    />
  );
}

function RenameDialog({ app, api, callbacks, onClose, returnFocusTo }: DialogProps): ReactNode {
  const titleId = useId();
  const [title, setTitle] = useState(app.title);
  // app.set takes a title with no space at either end, so the ends are trimmed for it.
  const next = title.trim();
  return (
    <ActionDialog
      title={`Rename ${app.title}`}
      description={"The new name applies straight away, for everyone who can see the app."}
      submit={{ label: "Rename", busy: "Renaming…" }}
      disabled={next === "" || next === app.title}
      onSubmit={async () => {
        callbacks.onChanged(await api.renameApp(app.id, next));
      }}
      onClose={onClose}
      returnFocusTo={returnFocusTo}
    >
      <div className="flex flex-col gap-2">
        <Label htmlFor={titleId}>Title</Label>
        <Input
          id={titleId}
          value={title}
          maxLength={MAX_TITLE}
          autoFocus
          onChange={(event) => {
            setTitle(event.target.value);
          }}
        />
        <p className="text-xs text-fg-3">One line, up to {MAX_TITLE} characters.</p>
      </div>
    </ActionDialog>
  );
}

function DescriptionDialog({
  app,
  api,
  callbacks,
  onClose,
  returnFocusTo,
}: DialogProps): ReactNode {
  const id = useId();
  const before = app.description ?? "";
  const [description, setDescription] = useState(before);
  const next = description.trim();
  return (
    <ActionDialog
      title={`Edit description of ${app.title}`}
      description="Leave it blank to remove the description."
      submit={{ label: "Save", busy: "Saving…" }}
      disabled={next === before}
      onSubmit={async () => {
        callbacks.onChanged(await api.setAppDescription(app.id, next === "" ? null : next));
      }}
      onClose={onClose}
      returnFocusTo={returnFocusTo}
    >
      <div className="flex flex-col gap-2">
        <Label htmlFor={id}>Description</Label>
        <textarea
          id={id}
          rows={3}
          className="w-full resize-y rounded-md border border-input bg-background px-3 py-2 text-sm focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
          value={description}
          autoFocus
          onChange={(event) => {
            setDescription(event.target.value);
          }}
        />
      </div>
    </ActionDialog>
  );
}

function OwnerDialog({ app, api, callbacks, onClose, returnFocusTo }: DialogProps): ReactNode {
  const ownerId = useId();
  const [owner, setOwner] = useState(app.owner ?? NOBODY);
  const access = useLoad(useCallback(async () => api.getAccess(), [api]));
  const people = access.state === "loaded" ? (access.value.people ?? []) : [];
  // Keep the owner listed even if access.yaml no longer has them.
  const choices =
    app.owner === undefined || people.includes(app.owner) ? people : [app.owner, ...people];
  return (
    <ActionDialog
      title={`Owner of ${app.title}`}
      description={
        "The owner always sees the app, and can lock it. The change applies straight away, for everyone who can see the app."
      }
      submit={{ label: "Save", busy: "Saving…" }}
      disabled={owner === NOBODY || owner === app.owner}
      onSubmit={async () => {
        callbacks.onChanged(await api.setAppOwner(app.id, owner));
      }}
      onClose={onClose}
      returnFocusTo={returnFocusTo}
    >
      <div className="flex flex-col gap-2">
        <Label htmlFor={ownerId}>Owner</Label>
        <Choice
          id={ownerId}
          label="Owner"
          className="w-80"
          value={owner}
          disabled={access.state !== "loaded"}
          options={choices.map((email) => ({ value: email, label: email }))}
          placeholder={access.state === "loading" ? "Loading people…" : "No owner"}
          onChange={setOwner}
        />
        {access.state === "failed" ? (
          <Problem text={access.message} className="text-sm text-destructive" />
        ) : null}
      </div>
    </ActionDialog>
  );
}

interface ColorsProps {
  readonly color: Color | undefined;
  readonly onPick: (color: Color | undefined) => void;
}

function Colors({ color, onPick }: ColorsProps): ReactNode {
  return (
    <RadixRadioGroup.Root
      aria-label="Color"
      value={color ?? ""}
      loop
      onValueChange={(value) => {
        onPick(COLORS.find((name) => name === value));
      }}
      className="flex flex-wrap gap-1.5"
    >
      <RadixRadioGroup.Item
        value=""
        aria-label="No color"
        title="No color"
        className={cn(PICK, "size-8 text-fg-3", color === undefined && "bg-selected")}
      >
        <BanIcon aria-hidden="true" className="size-4" />
      </RadixRadioGroup.Item>
      {COLORS.map((name) => (
        <RadixRadioGroup.Item
          key={name}
          value={name}
          aria-label={nameOf(name)}
          title={nameOf(name)}
          className={cn(PICK, "size-8", name === color && "bg-selected")}
        >
          <span aria-hidden="true" className={cn("size-4 rounded-full", FILL[name])} />
        </RadixRadioGroup.Item>
      ))}
    </RadixRadioGroup.Root>
  );
}

function IconDialog({ app, api, callbacks, onClose, returnFocusTo }: DialogProps): ReactNode {
  const [icon, setIcon] = useState(app.icon);
  const [color, setColor] = useState(app.color);
  return (
    <ActionDialog
      title={`Icon and color for ${app.title}`}
      description={"How the app looks on the Apps page, for everyone who can see it."}
      submit={{ label: "Save", busy: "Saving…" }}
      disabled={icon === app.icon && color === app.color}
      onSubmit={async () => {
        callbacks.onChanged(await api.setAppIcon(app.id, { icon, color }));
      }}
      onClose={onClose}
      returnFocusTo={returnFocusTo}
    >
      <div className="flex items-center gap-3">
        <Tile look={{ icon, color }} />
        <Colors color={color} onPick={setColor} />
      </div>
      <Icons icon={icon} onPick={setIcon} />
    </ActionDialog>
  );
}

function VisibilityDialog({ app, api, callbacks, onClose, returnFocusTo }: DialogProps): ReactNode {
  const [visibility, setVisibility] = useState<Visibility>(app.visibility);
  const [groups, setGroups] = useState<ReadonlySet<string>>(new Set(app.groups));
  const access = useLoad(useCallback(async () => api.getAccess(), [api]));
  const unchanged =
    visibility === app.visibility && (visibility === "workspace" || sameGroups(groups, app.groups));
  return (
    <ActionDialog
      title={`Who sees ${app.title}`}
      description="The change applies straight away, for everyone who can see the app."
      submit={{ label: "Save", busy: "Saving…" }}
      disabled={unchanged}
      onSubmit={async () => {
        const sharing =
          visibility === "workspace" ? { visibility } : { visibility, groups: [...groups] };
        callbacks.onChanged(await api.setAppVisibility(app.id, sharing));
        reportWrote();
      }}
      onClose={onClose}
      returnFocusTo={returnFocusTo}
    >
      <p className="text-sm leading-6 text-fg-2">
        Shared notes on this app, its charts and datasets follow the new audience. Personal notes
        stay private.{" "}
        <Link
          href={objectPath(`app:${app.id}`)}
          className="text-info hover:underline"
          onClick={onClose}
        >
          Review shared notes
        </Link>
      </p>
      <RadioGroup
        value={visibility}
        onValueChange={(value) => {
          setVisibility(value === "workspace" ? "workspace" : "restricted");
        }}
        className="gap-4"
      >
        <VisibilityChoice value="restricted" title="Restricted">
          Only these groups, its owner, and admins.
        </VisibilityChoice>
        {visibility === "restricted" ? (
          <GroupList load={access} current={app.groups} chosen={groups} onChange={setGroups} />
        ) : null}
        <VisibilityChoice value="workspace" title="Workspace">
          Everyone who can sign in, including people who joined by their email&apos;s domain.
        </VisibilityChoice>
      </RadioGroup>
    </ActionDialog>
  );
}

function sameGroups(chosen: ReadonlySet<string>, current: readonly string[]): boolean {
  return chosen.size === current.length && current.every((group) => chosen.has(group));
}

function VisibilityChoice(props: {
  value: Visibility;
  title: string;
  children: ReactNode;
}): ReactNode {
  const { value, title, children } = props;
  const id = `visibility-${value}`;
  return (
    <div className="flex items-start gap-3">
      <RadioGroupItem id={id} value={value} className="mt-0.5" />
      <Label htmlFor={id} className="flex-col items-start gap-1">
        {title}
        <span className="leading-snug font-normal text-fg-2">{children}</span>
      </Label>
    </div>
  );
}

interface GroupListProps {
  readonly load: Load<AccessResult>;
  /** The groups the app names now, kept in the list even if access.yaml no longer has one. */
  readonly current: readonly string[];
  readonly chosen: ReadonlySet<string>;
  readonly onChange: (groups: ReadonlySet<string>) => void;
}

function GroupList({ load, current, chosen, onChange }: GroupListProps): ReactNode {
  if (load.state !== "loaded") {
    return (
      <p role={load.state === "failed" ? "alert" : undefined} className="pl-7 text-sm text-fg-3">
        {load.state === "failed" ? load.message : "Loading groups…"}
      </p>
    );
  }
  const listed = load.value.groups;
  const names = new Set(listed.map(({ name }) => name));
  const groups: GroupInfo[] = [
    ...listed,
    ...current.filter((name) => !names.has(name)).map((name) => ({ name })),
  ];
  return (
    <fieldset className="flex max-h-60 flex-col gap-3 overflow-y-auto pl-7">
      <legend className="sr-only">Groups</legend>
      {groups.map(({ name, description }) => {
        const id = `group-${name}`;
        return (
          <div key={name} className="flex items-start gap-3">
            <Checkbox
              id={id}
              className="mt-0.5"
              checked={chosen.has(name)}
              onCheckedChange={(checked) => {
                const next = new Set(chosen);
                if (checked === true) {
                  next.add(name);
                } else {
                  next.delete(name);
                }
                onChange(next);
              }}
            />
            <Label htmlFor={id} className="flex-col items-start gap-1">
              {name}
              {description === undefined ? null : (
                <span className="leading-snug font-normal text-fg-2">{description}</span>
              )}
            </Label>
          </div>
        );
      })}
    </fieldset>
  );
}

const DIALOGS = {
  rename: RenameDialog,
  description: DescriptionDialog,
  icon: IconDialog,
  visibility: VisibilityDialog,
  owner: OwnerDialog,
  lock: LockDialog,
  unlock: UnlockDialog,
  archive: ArchiveDialog,
  remove: RemoveDialog,
  history: HistoryDialog,
} as const satisfies Readonly<Record<string, (props: DialogProps) => ReactNode>>;

export type DialogKind = keyof typeof DIALOGS;

export interface OpenDialog {
  readonly kind: DialogKind;
  readonly app: MenuApp;
  readonly callbacks: MenuCallbacks;
}

interface MenuDialogProps {
  readonly dialog: OpenDialog;
  readonly api: MenuApi;
  readonly notify: (text: string) => void;
  readonly onClose: () => void;
  readonly returnFocusTo: DialogProps["returnFocusTo"];
}

export function MenuDialog(props: MenuDialogProps): ReactNode {
  const { dialog, api, notify, onClose, returnFocusTo } = props;
  const Shown = DIALOGS[dialog.kind];
  return (
    <Shown
      app={dialog.app}
      api={api}
      callbacks={dialog.callbacks}
      notify={notify}
      onClose={onClose}
      returnFocusTo={returnFocusTo}
    />
  );
}
