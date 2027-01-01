// The dialogs the app's "⋯" menu opens, by kind (concept/interface.md#app-and-hub-pages).
import { COLORS, type AccessResult, type Color, type GroupInfo } from "@dipper/core/browser";
import Type from "typebox";
import { run } from "../api.ts";
import { navigate } from "../navigation/router.tsx";
import { reportWrote } from "../data/change-signal.ts";
import { BanIcon } from "lucide-react";
import { RadioGroup as RadixRadioGroup } from "radix-ui";
import { useCallback, useId, useRef, useState, type ReactNode } from "react";
import { Button } from "../../vendor/shadcn/button.tsx";
import { Checkbox } from "../../vendor/shadcn/checkbox.tsx";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "../../vendor/shadcn/dialog.tsx";
import { Input } from "../../vendor/shadcn/input.tsx";
import { Label } from "../../vendor/shadcn/label.tsx";
import { RadioGroup, RadioGroupItem } from "../../vendor/shadcn/radio-group.tsx";
import { cn } from "../../vendor/shadcn/utils.ts";
import { ActionDialog } from "../components/action-dialog.tsx";
import { Icons, PICK_BUTTON, pickName } from "../components/icon-picker.tsx";
import { FILL, Tile } from "../components/look.tsx";
import { Problem } from "../states/problem.tsx";
import { useLoad, type Load } from "../data/load.ts";
import { Choice } from "../inputs/fields.tsx";
import { AppInstructionsDialog } from "./app-instructions-dialog.tsx";
import { FolderDialog } from "./folder-dialog.tsx";
import { HistoryDialog } from "./history-dialog.tsx";
import {
  setAhead,
  type DialogProps,
  type MenuApi,
  type MenuApp,
  type MenuCallbacks,
} from "./types.ts";
import { TextArea } from "../components/text-area.tsx";

/** The longest title app.set takes. */
const MAX_TITLE = 120;

const NOBODY = "";

type Visibility = "restricted" | "workspace";

interface Confirming {
  readonly verb: string;
  readonly description: string;
  readonly submit: { readonly label: string; readonly busy: string };
  readonly destructive?: boolean;
  readonly act: (props: DialogProps) => Promise<void>;
}

/** A dialog that only asks first, then acts. */
const confirming = ({ verb, act, ...words }: Confirming) =>
  function ConfirmDialog(props: DialogProps): ReactNode {
    return (
      <ActionDialog
        {...words}
        title={`${verb} ${props.app.title}?`}
        onSubmit={async () => act(props)}
        onClose={props.onClose}
        returnFocusTo={props.returnFocusTo}
      />
    );
  };

const Removed = Type.Object({ app: Type.String(), rowsLeft: Type.Optional(Type.String()) });

/** Leaves a deleted app's page, and has the pages that listed it read again. */
function leaveDeleted(): void {
  reportWrote();
  navigate("/apps");
}

/**
 * Deletes the app. When what it stored couldn't be cleared, it says so before it leaves the page,
 * since this dialog goes with the page.
 */
function RemoveDialog({ app, onClose, returnFocusTo }: DialogProps): ReactNode {
  const [rowsLeft, setRowsLeft] = useState<string>();
  // ActionDialog closes once its action ends, before it draws what the action found.
  const staysOpen = useRef(false);
  if (rowsLeft !== undefined) {
    const leave = () => {
      onClose();
      leaveDeleted();
    };
    return (
      <Dialog open onOpenChange={leave}>
        <DialogContent className="rounded-card shadow-pop sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{app.title} was deleted</DialogTitle>
            <DialogDescription>{rowsLeft}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button type="button" onClick={leave}>
              Go to Apps
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    );
  }
  return (
    <ActionDialog
      title={`Delete ${app.title}?`}
      description="This removes the app. Git keeps the app file."
      submit={{ label: "Delete app", busy: "Deleting…" }}
      destructive
      onSubmit={async () => {
        const removed = await run("app.remove", { app: app.id, confirm: true }, Removed);
        if (removed.rowsLeft === undefined) {
          leaveDeleted();
          return;
        }
        staysOpen.current = true;
        setRowsLeft(removed.rowsLeft);
      }}
      onClose={() => {
        if (!staysOpen.current) {
          onClose();
        }
      }}
      returnFocusTo={returnFocusTo}
    />
  );
}

const ONLY_COPY =
  "This app was never published, so its draft is the only copy. Deleting it drops every editor's changes and can't be undone.";

/**
 * Deletes a draft that was never published. It first reads how many records the draft holds, which
 * the list of apps doesn't say, and can be confirmed once it knows.
 */
function DiscardDialog({ app, api, onClose, returnFocusTo }: DialogProps): ReactNode {
  const { getDraft } = api;
  const read = useLoad(useCallback(async () => getDraft(app.id), [getDraft, app.id]));
  const records = {
    loading: () => "Checking for records entered in it…",
    // A draft that can't be read can still be deleted, and what it held is kept all the same.
    failed: () => "If it's a custom app, Dipper keeps any records entered in it for 30 days.",
    loaded: () => (read.state === "loaded" ? read.value.discard?.says : undefined),
  }[read.state]();
  return (
    <ActionDialog
      title={`Delete ${app.title}?`}
      description={[ONLY_COPY, ...(records === undefined ? [] : [records])].join(" ")}
      submit={{ label: "Delete draft", busy: "Deleting…" }}
      disabled={read.state === "loading"}
      destructive
      onSubmit={async () => {
        if (app.draft === undefined) {
          throw new Error(`${app.title} has no draft.`);
        }
        try {
          await api.discardDraft(app.id, app.draft.version);
        } catch (error) {
          // The draft may have changed, so the list reads it again for the next try.
          reportWrote();
          throw error;
        }
        leaveDeleted();
      }}
      onClose={onClose}
      returnFocusTo={returnFocusTo}
    />
  );
}

function DescriptionField({
  value,
  onChange,
}: {
  readonly value: string;
  readonly onChange: (value: string) => void;
}): ReactNode {
  const id = useId();
  return (
    <div className="flex flex-col gap-2">
      <Label htmlFor={id}>Description</Label>
      <TextArea
        id={id}
        rows={2}
        placeholder="Leave blank for no description"
        value={value}
        onChange={(event) => {
          onChange(event.target.value);
        }}
      />
    </div>
  );
}

function DetailsDialog(props: DialogProps): ReactNode {
  const { app, api, onClose, returnFocusTo } = props;
  const titleId = useId();
  const [title, setTitle] = useState(app.title);
  const originalDescription = app.description ?? "";
  const [description, setDescription] = useState(originalDescription);
  const [icon, setIcon] = useState(app.icon);
  const [color, setColor] = useState(app.color);
  const name = title.trim();
  const text = description.trim();
  const changes = {
    ...(name === app.title ? {} : { title: name }),
    ...(text === originalDescription ? {} : { description: text || undefined }),
    ...(icon === app.icon ? {} : { icon }),
    ...(color === app.color ? {} : { color }),
  };
  return (
    <ActionDialog
      title="Edit details"
      description="Changes apply to everyone who can see this app."
      submit={{ label: "Save", busy: "Saving…" }}
      disabled={name === "" || Object.keys(changes).length === 0}
      onSubmit={() => {
        setAhead(
          props,
          (now) => ({ ...now, ...changes }),
          async () => api.setAppDetails(app.id, changes),
        );
      }}
      onClose={onClose}
      returnFocusTo={returnFocusTo}
    >
      <div className="flex flex-col gap-2">
        <Label htmlFor={titleId}>Name</Label>
        <Input
          id={titleId}
          value={title}
          maxLength={MAX_TITLE}
          autoFocus
          onChange={(event) => {
            setTitle(event.target.value);
          }}
        />
        <p className="text-caption text-fg-3">One line, up to {MAX_TITLE} characters.</p>
      </div>
      <DescriptionField value={description} onChange={setDescription} />
      <div className="flex items-center gap-3">
        <Tile look={{ icon, color }} />
        <Colors color={color} onPick={setColor} />
      </div>
      <Icons icon={icon} onPick={setIcon} />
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
          <Problem text={access.message} className="text-body text-destructive" />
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
        className={cn(PICK_BUTTON, "size-8 text-fg-3", color === undefined && "bg-selected")}
      >
        <BanIcon aria-hidden="true" className="size-4" />
      </RadixRadioGroup.Item>
      {COLORS.map((name) => (
        <RadixRadioGroup.Item
          key={name}
          value={name}
          aria-label={pickName(name)}
          title={pickName(name)}
          className={cn(PICK_BUTTON, "size-8", name === color && "bg-selected")}
        >
          <span aria-hidden="true" className={cn("size-4 rounded-full", FILL[name])} />
        </RadixRadioGroup.Item>
      ))}
    </RadixRadioGroup.Root>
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
      <p role={load.state === "failed" ? "alert" : undefined} className="pl-7 text-body text-fg-3">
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
    <fieldset className="flex max-h-60 flex-col gap-3 overflow-y-auto pt-1 pl-7">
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
  details: DetailsDialog,
  instructions: AppInstructionsDialog,
  folder: FolderDialog,
  visibility: VisibilityDialog,
  owner: OwnerDialog,
  lock: confirming({
    verb: "Lock",
    description:
      "Only its owner and admins can then edit and publish it. Other editors see it as viewers do.",
    submit: { label: "Lock", busy: "Locking…" },
    act: async ({ app, api, callbacks }) => {
      callbacks.onChanged(await api.lockApp(app.id));
    },
  }),
  unlock: confirming({
    verb: "Unlock",
    description: "Any editor who can see it can then edit and publish it again.",
    submit: { label: "Unlock", busy: "Unlocking…" },
    act: async ({ app, api, callbacks }) => {
      callbacks.onChanged(await api.unlockApp(app.id));
    },
  }),
  archive: confirming({
    verb: "Archive",
    description:
      "It disappears for everyone: from Apps, search, Home, and hubs. Nothing is deleted, and an editor can restore it.",
    submit: { label: "Archive", busy: "Archiving…" },
    destructive: true,
    act: async ({ app, api, callbacks }) => {
      callbacks.onArchived(await api.archiveApp(app.id));
    },
  }),
  remove: RemoveDialog,
  discard: DiscardDialog,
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

export function MenuDialog({ dialog, ...rest }: MenuDialogProps): ReactNode {
  const Shown = DIALOGS[dialog.kind];
  return <Shown {...rest} app={dialog.app} callbacks={dialog.callbacks} />;
}
