import type { ReactNode } from "react";
import { pathOf, type InboxItem } from "@dipper/core/browser";
import {
  ArrowLeftIcon,
  CheckIcon,
  MailIcon,
  MessagesSquareIcon,
  Trash2Icon,
  Undo2Icon,
  UserPlusIcon,
} from "lucide-react";
import { lazy, Suspense, useCallback, useEffect, useRef, useState } from "react";
import { Button } from "../../../vendor/shadcn/button.tsx";
import { DropdownMenuItem } from "../../../vendor/shadcn/dropdown-menu.tsx";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  DialogFooter,
} from "../../../vendor/shadcn/dialog.tsx";
import { MoreMenu, MENU_ITEM } from "../../components/more-menu.tsx";
import { Link } from "../../navigation/router.tsx";
import { usePageChat } from "../../page-chat.ts";
import { useAction } from "../../data/action.ts";
import { reportInboxChanged } from "../../data/change-signal.ts";
import { useLoad } from "../../data/load.ts";
import { Loaded } from "../../states/loaded.tsx";
import { Problem } from "../../states/problem.tsx";
import { usePageTitle } from "../../states/title.ts";
import { Shared } from "./messages.tsx";
import { ThreadReaders } from "./audience.tsx";
import { AddPeople } from "./people.tsx";
import { withReview, type Reader, type Update } from "./model.ts";

const Private = lazy(async () => ({
  default: (await import("./private.tsx")).PrivateConversation,
}));

interface Actions {
  readonly onClose: () => void;
  readonly onMove: Update;
  readonly moving: boolean;
  readonly onRemoved: () => void;
}
interface ThreadProps extends Actions {
  readonly id: string;
  readonly reader: Reader;
  readonly version: number | undefined;
}
interface DetailProps extends Actions {
  readonly reader: Reader;
  readonly item: InboxItem;
  readonly update: Update;
}

export function Thread({ id, reader, version, ...actions }: ThreadProps): ReactNode {
  const { api } = reader;
  const load = useLoad(
    useCallback(async (signal: AbortSignal) => api.inboxGet(id, signal), [api, id]),
    { again: version ?? 0 },
  );
  const { change } = load;
  const update = useCallback(
    (item: InboxItem) => {
      change((old) => (item.version >= old.version ? item : old));
      reportInboxChanged();
    },
    [change],
  );
  return (
    <Loaded
      load={load}
      failed={({ message }) => (
        <div className="p-6">
          <Problem text={message} />
          <Button variant="link" onClick={actions.onClose}>
            Back to inbox
          </Button>
        </div>
      )}
    >
      {(item) => <Detail {...actions} item={item} reader={reader} update={update} />}
    </Loaded>
  );
}

function useRead({ item, reader, update }: DetailProps) {
  const action = useAction({ again: true });
  const read = useRef(0);
  const { id, version, unread } = item;
  const change = async (to: boolean) => {
    read.current = version;
    update(await reader.api.inboxMark({ id, version, unread: to }));
  };
  useEffect(() => {
    if (unread && read.current !== version && document.visibilityState !== "hidden") {
      action.run(async () => change(false));
    }
  });
  return {
    problem: action.problem,
    markUnread: () => {
      action.run(async () => change(true));
    },
  };
}

function Remove(props: DetailProps & { readonly onCancel: () => void }) {
  const { item, reader, onRemoved, onCancel, update } = props;
  const { busy, problem, run } = useAction();
  const [version] = useState(item.version);
  const stale = item.version !== version;
  const remove = async () => {
    if (stale) {
      onCancel();
      return;
    }
    await withReview(
      reader,
      item,
      update,
      async () => reader.api.inboxRemove(item.id, version),
      "The thread changed. Nothing was deleted.",
    );
    reportInboxChanged();
    onRemoved();
  };
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) {
          onCancel();
        }
      }}
    >
      <DialogContent>
        <DialogTitle>
          {stale ? "The thread changed" : "Delete this thread for everyone?"}
        </DialogTitle>
        <DialogDescription>
          {stale
            ? "Nothing was deleted. Review the latest messages before deleting the thread."
            : `All messages, attachments and requests in “${item.subject}” will be permanently deleted. Actions already taken will stay in effect.`}
        </DialogDescription>
        <Problem text={stale ? undefined : problem} />
        <DialogFooter>
          <Button variant="ghost" onClick={onCancel} disabled={busy}>
            Cancel
          </Button>
          <Button
            variant={stale ? "default" : "destructive"}
            disabled={busy}
            onClick={() => {
              run(remove);
            }}
          >
            {stale ? "Review thread" : "Delete for everyone"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function MoveButton({
  item,
  moving,
  move,
}: Pick<DetailProps, "item" | "moving"> & { readonly move: () => void }) {
  if (item.needsAnswer && !item.done) {
    return null;
  }
  return (
    <Button variant="ghost" size="sm" disabled={moving} onClick={move}>
      {item.done ? (
        <>
          <Undo2Icon /> Move to inbox
        </>
      ) : (
        <>
          <CheckIcon /> Done
        </>
      )}
    </Button>
  );
}

function ThreadDialog({
  props,
  dialog,
  cancel,
}: {
  readonly props: DetailProps;
  readonly dialog: "add" | "remove" | undefined;
  readonly cancel: () => void;
}) {
  const { item, reader, update } = props;
  return (
    <>
      {dialog === "add" ? (
        <AddPeople
          {...{ reader, item }}
          onAdded={(updated) => {
            update(updated);
            cancel();
          }}
          onCancel={cancel}
        />
      ) : null}
      {dialog === "remove" ? <Remove {...props} onCancel={cancel} /> : null}
    </>
  );
}

function Controls(props: DetailProps & { readonly markUnread: () => void }) {
  const { item, reader, moving, onMove, markUnread } = props;
  const [dialog, setDialog] = useState<"add" | "remove">();
  const move = () => {
    onMove(item);
  };
  const cancel = () => {
    setDialog(undefined);
  };
  const manual = item.source === "message";
  return (
    <div className="flex shrink-0 items-center gap-1">
      <MoveButton {...{ item, moving, move }} />
      <MoreMenu label="Message actions">
        <DropdownMenuItem className={MENU_ITEM} onSelect={markUnread}>
          <MailIcon />
          Mark unread
        </DropdownMenuItem>
        {manual ? (
          <DropdownMenuItem
            className={MENU_ITEM}
            onSelect={() => {
              setDialog("add");
            }}
          >
            <UserPlusIcon />
            Add people
          </DropdownMenuItem>
        ) : null}
        {item.needsAnswer && !item.done ? (
          <DropdownMenuItem className={MENU_ITEM} disabled={moving} onSelect={move}>
            <CheckIcon />
            Move to Done without answering
          </DropdownMenuItem>
        ) : null}
        {manual && item.starter === reader.me ? (
          <DropdownMenuItem
            className={`${MENU_ITEM} text-destructive`}
            onSelect={() => {
              setDialog("remove");
            }}
          >
            <Trash2Icon />
            Delete for everyone
          </DropdownMenuItem>
        ) : null}
      </MoreMenu>
      <ThreadDialog {...{ props, dialog, cancel }} />
    </div>
  );
}

/** Where the page of what sent the message is, by how its thread's id starts. */
const ORIGINS = {
  alert: ["Open alert", (id: string) => pathOf({ page: "alerts", alert: id })],
  workflow: ["See its steps", (run: string) => pathOf({ page: "run", run })],
} as const;

function Origin({ item: { id, source } }: Pick<DetailProps, "item">) {
  if (source !== "alert" && source !== "workflow") {
    return null;
  }
  const [words, page] = ORIGINS[source];
  return (
    <Link
      className="shrink-0 text-sm text-brand-strong hover:underline"
      href={page(id.slice(`${source}-`.length))}
    >
      {words}
    </Link>
  );
}

function Discuss({ item, reader }: Pick<DetailProps, "item" | "reader">) {
  const chat = usePageChat();
  const action = useAction({ again: true });
  if (!chat || item.source !== "message") {
    return null;
  }
  const open = async () => {
    const { id } = await reader.api.inboxDiscuss(item.id);
    chat.open(id);
  };
  return (
    <div className="min-w-0">
      <Button
        variant="ghost"
        size="sm"
        aria-label="Discuss privately"
        title="Discuss this thread privately without answering"
        disabled={action.busy}
        onClick={() => {
          action.run(open);
        }}
      >
        <MessagesSquareIcon /> <span className="hidden sm:inline">Discuss privately</span>
      </Button>
      <Problem text={action.problem} />
    </div>
  );
}

function Detail(props: DetailProps) {
  const { item, reader, onClose, update } = props;
  const { problem, markUnread } = useRead(props);
  usePageTitle(`${item.subject} · Inbox`);
  const privateChat = item.source === "message" ? undefined : item.conversation;
  return (
    <>
      <header className="flex min-h-14 shrink-0 items-center justify-between gap-1 px-3 py-2 sm:gap-3 sm:px-4">
        <Button
          className="lg:hidden"
          size="icon-sm"
          variant="ghost"
          aria-label="Back to inbox"
          onClick={onClose}
        >
          <ArrowLeftIcon />
        </Button>
        <div className="min-w-0 flex-1 truncate text-sm font-semibold">
          {privateChat !== undefined ? item.subject : null}
          {item.source === "message" && item.participants.length > 3 ? (
            <ThreadReaders people={item.participants} me={reader.me} directory={reader.directory} />
          ) : null}
        </div>
        <Origin item={item} />
        <Discuss {...{ item, reader }} />
        <Controls {...props} markUnread={markUnread} />
      </header>
      <Problem className="px-5" text={problem} />
      {privateChat !== undefined ? (
        <Suspense>
          <Private id={privateChat} onClose={onClose} />
        </Suspense>
      ) : (
        <Shared {...{ item, reader, update }} />
      )}
    </>
  );
}
