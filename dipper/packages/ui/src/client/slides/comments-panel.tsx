// Clean spatial comments drawer inspired by Claude Slides: human-readable slide headers,
// initials avatars, active-thread reply/apply controls, and a single bottom "Send all to Dipper" action.
import { useState, type ReactNode } from "react";
import { CheckIcon, RotateCcwIcon, SparklesIcon, XIcon } from "lucide-react";
import type { CommentAnchor, Slide, SlideCommentThread } from "@dipper/core/browser";
import { TextArea } from "../components/text-area.tsx";

interface CommentsPanelProps {
  readonly slides?: readonly Slide[] | undefined;
  readonly activeSlideId?: string | undefined;
  readonly comments: readonly SlideCommentThread[];
  readonly activeCommentId: string | null;
  readonly pendingAnchor: CommentAnchor | null;
  readonly editable: boolean;
  readonly onSelectThread: (thread: SlideCommentThread) => void;
  readonly onCreateComment: (anchor: CommentAnchor, text: string, aimedAtDipper: boolean) => void;
  readonly onCancelPending: () => void;
  readonly onReply: (threadId: string, text: string) => void;
  readonly onToggleResolve: (threadId: string) => void;
  readonly onRunDipperThread: (threadId: string) => void;
  readonly onRunAllDipper: () => void;
  readonly onClose: () => void;
}

const KIND_LABELS: Readonly<Record<string, string>> = {
  chart: "Chart",
  number: "KPI",
  table: "Table",
  shape: "Shape",
  image: "Image",
};

const TEXT_ROLE_LABELS: Readonly<Record<string, string>> = {
  title: "Title",
  heading: "Heading",
};

function slideMetaOf(
  slides: readonly Slide[] | undefined,
  slideId: string,
): { num: string; title: string } {
  const idx = slides?.findIndex((s) => s.id === slideId) ?? -1;
  return idx >= 0 && slides?.[idx] !== undefined
    ? { num: `Slide ${String(idx + 1)}`, title: slides[idx].title ?? "" }
    : { num: slideId, title: "" };
}

function elementKindLabel(el: Slide["elements"][number]): string {
  return el.kind === "text"
    ? (TEXT_ROLE_LABELS[el.role ?? ""] ?? "Text")
    : (KIND_LABELS[el.kind] ?? "Element");
}

function targetLabel(anchor: CommentAnchor, slides: readonly Slide[] | undefined): string {
  if (anchor.kind === "region") {
    const n = anchor.elementIds.length;
    return n === 0 ? "Whole slide" : `${String(n)} ${n === 1 ? "item" : "items"}`;
  }
  const el = slides
    ?.find((s) => s.id === anchor.slideId)
    ?.elements.find((item) => item.id === anchor.elementId);
  return el === undefined ? "Element" : elementKindLabel(el);
}

function initialsOf(name: string): string {
  const parts = name.trim().split(/\s+/);
  return parts.length >= 2
    ? `${parts[0]?.[0] ?? ""}${parts[1]?.[0] ?? ""}`.toUpperCase()
    : name.slice(0, 2).toUpperCase();
}

function NewCommentFooter({
  editable,
  askDipper,
  canSubmit,
  onToggleDipper,
  onSubmit,
}: {
  readonly editable: boolean;
  readonly askDipper: boolean;
  readonly canSubmit: boolean;
  readonly onToggleDipper: (next: boolean) => void;
  readonly onSubmit: () => void;
}): ReactNode {
  return (
    <div className="mt-2 flex items-center justify-between gap-2">
      {editable ? (
        <label className="inline-flex cursor-pointer items-center gap-1.5 text-caption text-fg-2">
          <input
            type="checkbox"
            checked={askDipper}
            onChange={(event) => {
              onToggleDipper(event.target.checked);
            }}
          />
          Send to Dipper
        </label>
      ) : (
        <span className="text-caption text-muted-foreground">Comment</span>
      )}
      <button
        type="button"
        disabled={!canSubmit}
        onClick={onSubmit}
        className="rounded-md bg-primary px-2.5 py-1 text-caption font-medium text-primary-foreground disabled:opacity-40"
      >
        Post
      </button>
    </div>
  );
}

function NewCommentForm({
  anchor,
  slides,
  editable,
  onSubmit,
  onCancel,
}: {
  readonly anchor: CommentAnchor;
  readonly slides: readonly Slide[] | undefined;
  readonly editable: boolean;
  readonly onSubmit: (text: string, aimedAtDipper: boolean) => void;
  readonly onCancel: () => void;
}): ReactNode {
  const [text, setText] = useState("");
  const [askDipper, setAskDipper] = useState(editable);
  const meta = slideMetaOf(slides, anchor.slideId);
  const submit = (): void => {
    if (text.trim() !== "") {
      onSubmit(text.trim(), editable && askDipper);
      setText("");
    }
  };
  return (
    <div className="border-b border-border bg-muted/30 p-3">
      <div className="mb-1.5 flex items-center justify-between gap-2">
        <span className="truncate text-caption font-medium text-foreground">
          {meta.num} · {targetLabel(anchor, slides)}
        </span>
        <button
          type="button"
          aria-label="Cancel comment"
          onClick={onCancel}
          className="rounded-md p-0.5 text-fg-2 hover:bg-muted"
        >
          <XIcon className="size-3.5" />
        </button>
      </div>
      <TextArea
        aria-label="New comment"
        value={text}
        onChange={(e) => {
          setText(e.target.value);
        }}
        placeholder={askDipper ? "Ask Dipper to change this..." : "Add a comment..."}
        rows={2}
        autoFocus
        className="resize-none bg-background"
      />
      <NewCommentFooter
        editable={editable}
        askDipper={askDipper}
        canSubmit={text.trim() !== ""}
        onToggleDipper={setAskDipper}
        onSubmit={submit}
      />
    </div>
  );
}

function ActiveThreadActions({
  showDipper,
  onReply,
  onRunDipper,
}: {
  readonly showDipper: boolean;
  readonly onReply: (text: string) => void;
  readonly onRunDipper: () => void;
}): ReactNode {
  const [reply, setReply] = useState("");
  const send = (): void => {
    if (reply.trim() !== "") {
      onReply(reply.trim());
      setReply("");
    }
  };
  return (
    <div
      className="mt-2.5 flex flex-col gap-1.5"
      onClick={(event) => {
        event.stopPropagation();
      }}
    >
      {showDipper ? (
        <button
          type="button"
          onClick={onRunDipper}
          className="inline-flex w-fit items-center gap-1.5 rounded-md bg-muted px-2.5 py-1 text-caption font-medium text-foreground transition-colors hover:bg-muted/80"
        >
          <SparklesIcon className="size-3" />
          Send to Dipper
        </button>
      ) : null}
      <div className="flex gap-1">
        <TextArea
          aria-label="Reply to comment"
          value={reply}
          onChange={(e) => {
            setReply(e.target.value);
          }}
          placeholder="Reply..."
          rows={1}
          className="min-h-8 resize-none bg-background py-1 text-caption"
        />
        <button
          type="button"
          disabled={reply.trim() === ""}
          onClick={send}
          className="rounded-md border border-border bg-background px-2 text-caption font-medium text-foreground hover:bg-muted disabled:opacity-40"
        >
          Send
        </button>
      </div>
    </div>
  );
}

function ThreadMessages({
  messages,
  scope,
}: {
  readonly messages: SlideCommentThread["messages"];
  readonly scope: string;
}): ReactNode {
  return (
    <div className="flex flex-col gap-2">
      {messages.map((msg, idx) => (
        <div key={msg.id} className="flex flex-col gap-1">
          <div className="flex items-center gap-2 text-caption">
            <span className="inline-flex size-5 shrink-0 items-center justify-center rounded-full bg-muted text-badge font-semibold text-foreground">
              {msg.role === "dipper" ? "D" : initialsOf(msg.author)}
            </span>
            <span className="font-medium text-foreground">
              {msg.role === "dipper" ? "Dipper" : msg.author}
            </span>
            {idx === 0 ? <span className="text-muted-foreground">· {scope}</span> : null}
          </div>
          <p className="text-body text-foreground">{msg.text}</p>
        </div>
      ))}
    </div>
  );
}

function ThreadRow(props: {
  readonly thread: SlideCommentThread;
  readonly slides: readonly Slide[] | undefined;
  readonly viewing: boolean;
  readonly active: boolean;
  readonly editable: boolean;
  readonly onSelect: () => void;
  readonly onReply: (text: string) => void;
  readonly onToggleResolve: () => void;
  readonly onRunDipper: () => void;
}): ReactNode {
  const { thread, slides, viewing, active, editable } = props;
  const isOpen = thread.status === "open";
  const meta = slideMetaOf(slides, thread.anchor.slideId);
  return (
    <div
      onClick={props.onSelect}
      className={`group cursor-pointer border-b border-border/60 px-3.5 py-3 transition-colors ${active ? "bg-muted/45" : "hover:bg-muted/25"}`}
    >
      <div className="mb-2 flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-1.5 text-caption">
          <span className="shrink-0 font-medium text-foreground">{meta.num}</span>
          {meta.title !== "" ? (
            <span className="truncate text-muted-foreground">{meta.title}</span>
          ) : null}
        </div>
        <div className="flex shrink-0 items-center gap-1">
          {viewing ? <span className="text-caption text-muted-foreground">Viewing</span> : null}
          <button
            type="button"
            aria-label={isOpen ? "Resolve thread" : "Reopen thread"}
            onClick={(e) => {
              e.stopPropagation();
              props.onToggleResolve();
            }}
            className="rounded-md p-1 text-fg-2 opacity-0 transition-opacity hover:bg-muted group-hover:opacity-100"
          >
            {isOpen ? <CheckIcon className="size-3.5" /> : <RotateCcwIcon className="size-3.5" />}
          </button>
        </div>
      </div>
      <ThreadMessages messages={thread.messages} scope={targetLabel(thread.anchor, slides)} />
      {isOpen && active ? (
        <ActiveThreadActions
          showDipper={editable && thread.aimedAtDipper === true}
          onReply={props.onReply}
          onRunDipper={props.onRunDipper}
        />
      ) : null}
    </div>
  );
}

function CommentsHeader({
  filter,
  onToggleFilter,
  onClose,
}: {
  readonly filter: "open" | "resolved";
  readonly onToggleFilter: () => void;
  readonly onClose: () => void;
}): ReactNode {
  return (
    <div className="flex items-center justify-between border-b border-border px-3.5 py-2.5">
      <span className="text-label font-semibold text-foreground">All comments</span>
      <div className="flex items-center gap-1">
        <button
          type="button"
          onClick={onToggleFilter}
          className="rounded-md px-2 py-1 text-caption text-fg-2 hover:bg-muted hover:text-foreground"
        >
          {filter === "open" ? "Resolved" : "Open"}
        </button>
        <button
          type="button"
          aria-label="Close comments"
          onClick={onClose}
          className="rounded-md p-1 text-fg-2 hover:bg-muted hover:text-foreground"
        >
          <XIcon className="size-4" />
        </button>
      </div>
    </div>
  );
}

function CommentsBatchFooter({
  count,
  onRunAll,
}: {
  readonly count: number;
  readonly onRunAll: () => void;
}): ReactNode {
  return (
    <div className="border-t border-border p-3">
      <button
        type="button"
        onClick={onRunAll}
        className="inline-flex w-full items-center justify-center gap-1.5 rounded-md bg-muted px-3 py-1.5 text-label font-medium text-foreground transition-colors hover:bg-muted/80"
      >
        <SparklesIcon className="size-3.5" />
        Send all {String(count)} to Dipper
      </button>
    </div>
  );
}

function CommentsThreadList({
  props,
  shown,
  filter,
}: {
  readonly props: CommentsPanelProps;
  readonly shown: readonly SlideCommentThread[];
  readonly filter: "open" | "resolved";
}): ReactNode {
  if (shown.length === 0 && props.pendingAnchor === null) {
    return (
      <p className="px-4 py-8 text-center text-caption text-muted-foreground">
        {filter === "open"
          ? "Click Ask Dipper below the slide, then click an item or drag a box."
          : "No resolved comments yet."}
      </p>
    );
  }
  return shown.map((thread) => (
    <ThreadRow
      key={thread.id}
      thread={thread}
      slides={props.slides}
      viewing={thread.anchor.slideId === props.activeSlideId}
      active={thread.id === props.activeCommentId}
      editable={props.editable}
      onSelect={() => {
        props.onSelectThread(thread);
      }}
      onReply={(text) => {
        props.onReply(thread.id, text);
      }}
      onToggleResolve={() => {
        props.onToggleResolve(thread.id);
      }}
      onRunDipper={() => {
        props.onRunDipperThread(thread.id);
      }}
    />
  ));
}

export function CommentsPanel(props: CommentsPanelProps): ReactNode {
  const [filter, setFilter] = useState<"open" | "resolved">("open");
  const openDipperCount = props.comments.filter(
    (t) => t.status === "open" && t.aimedAtDipper === true,
  ).length;
  const shown = props.comments.filter((t) => t.status === filter);
  const pending = props.pendingAnchor;

  return (
    <aside className="flex w-80 shrink-0 flex-col border-l border-border bg-card">
      <CommentsHeader
        filter={filter}
        onToggleFilter={() => {
          setFilter(filter === "open" ? "resolved" : "open");
        }}
        onClose={props.onClose}
      />
      <div className="flex flex-1 flex-col overflow-y-auto">
        {pending !== null ? (
          <NewCommentForm
            anchor={pending}
            slides={props.slides}
            editable={props.editable}
            onSubmit={(text, aimed) => {
              props.onCreateComment(pending, text, aimed);
            }}
            onCancel={props.onCancelPending}
          />
        ) : null}
        <CommentsThreadList props={props} shown={shown} filter={filter} />
      </div>
      {props.editable && filter === "open" && openDipperCount > 0 ? (
        <CommentsBatchFooter count={openDipperCount} onRunAll={props.onRunAllDipper} />
      ) : null}
    </aside>
  );
}
