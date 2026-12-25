import type { ReactNode } from "react";
import type { InboxItem } from "@dipper/core/browser";
import { ArrowLeftIcon, CheckIcon, MailIcon, MessagesSquareIcon, Undo2Icon } from "lucide-react";
import { lazy, Suspense, useCallback, useEffect, useRef } from "react";
import { Button } from "../../../vendor/shadcn/button.tsx";
import { DropdownMenuItem } from "../../../vendor/shadcn/dropdown-menu.tsx";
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
import type { Reader, Update } from "./model.ts";

const Private = lazy(async () => ({
  default: (await import("./private.tsx")).PrivateConversation,
}));

interface Actions {
  readonly onClose: () => void;
  readonly onMove: Update;
  readonly moving: boolean;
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

function Controls(props: DetailProps & { readonly markUnread: () => void }) {
  const { item, moving, onMove, markUnread } = props;
  const move = () => {
    onMove(item);
  };
  return (
    <div className="flex shrink-0 items-center gap-1">
      <MoveButton {...{ item, moving, move }} />
      <MoreMenu label="Item actions">
        <DropdownMenuItem className={MENU_ITEM} onSelect={markUnread}>
          <MailIcon />
          Mark unread
        </DropdownMenuItem>
        {item.needsAnswer && !item.done ? (
          <DropdownMenuItem className={MENU_ITEM} disabled={moving} onSelect={move}>
            <CheckIcon />
            Move to Done without answering
          </DropdownMenuItem>
        ) : null}
      </MoreMenu>
    </div>
  );
}

function Discuss({ item, reader }: Pick<DetailProps, "item" | "reader">) {
  const chat = usePageChat();
  const action = useAction({ again: true });
  if (!chat || item.source !== "approval") {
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
        title="Discuss this request privately without answering"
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
  const privateChat = item.source === "approval" ? undefined : item.conversation;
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
        <div className="min-w-0 flex-1 truncate text-body font-semibold">
          {privateChat !== undefined ? item.subject : null}
        </div>
        {item.source === "alert" ? (
          <Link
            className="shrink-0 text-body text-brand-strong hover:underline"
            href={`/alerts/${item.id.slice("alert-".length)}`}
          >
            Open alert
          </Link>
        ) : null}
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
