import type { ReactNode } from "react";
import {
  listed,
  outsideThread,
  type InboxAttachment,
  type InboxItem,
  type InboxProposal,
  type InboxSend,
} from "@dipper/core/browser";
import {
  ArrowUpIcon,
  AtSignIcon,
  ChartLineIcon,
  FileTextIcon,
  HandIcon,
  LinkIcon,
  XIcon,
} from "lucide-react";
import { useRef, useState } from "react";
import { Button } from "../../../vendor/shadcn/button.tsx";
import { Dialog, DialogContent } from "../../../vendor/shadcn/dialog.tsx";
import { useAction } from "../../data/action.ts";
import { Problem } from "../../states/problem.tsx";
import { AttachChart, AttachFile, AttachLink } from "./compose-attachments.tsx";
import { AttachRequest } from "./compose-request.tsx";
import { COLUMN, withReview, type Reader, type Update } from "./model.ts";
import { AddPeople } from "./people.tsx";
import type { SharedProps } from "./requests.tsx";

type Tool = "chart" | "file" | "link" | "request";

interface ComposeProps {
  readonly reader: Reader;
  readonly to: string[];
  readonly item?: InboxItem;
  readonly subject?: string;
  readonly onSent: Update;
  readonly onInclude?: (people: string[]) => void;
}

interface Draft {
  readonly text: string;
  readonly attachments: InboxAttachment[];
  readonly request?: InboxProposal | undefined;
  readonly audience?: string[] | undefined;
}
const EMPTY: Draft = { text: "", attachments: [] };

function Extras({
  draft,
  change,
}: {
  readonly draft: Draft;
  readonly change: (patch: Partial<Draft>) => void;
}) {
  const { attachments, request } = draft;
  return (
    <>
      {attachments.map((attachment, index) => (
        <div key={String(index)} className="flex min-w-0 items-center gap-2 text-xs">
          <span className="min-w-0 truncate">
            {attachment.kind === "file" ? attachment.name : attachment.title}
          </span>
          <Button
            size="icon-xs"
            variant="ghost"
            aria-label="Remove attachment"
            onClick={() => {
              change({ attachments: attachments.filter((_, i) => i !== index) });
            }}
          >
            <XIcon />
          </Button>
        </div>
      ))}
      {request ? (
        <div className="flex items-center justify-between gap-2 rounded-control bg-sunken px-3 py-2 text-[13px]">
          <span className="min-w-0 wrap-anywhere">
            For {request.to} ·{" "}
            {request.investigation ??
              request.commands?.map((c) => `${c.command} ${JSON.stringify(c.input)}`).join(", ")}
          </span>
          <Button
            size="icon-xs"
            variant="ghost"
            aria-label="Remove request"
            onClick={() => {
              change({ request: undefined });
            }}
          >
            <XIcon />
          </Button>
        </div>
      ) : null}
    </>
  );
}

interface Editor {
  readonly props: ComposeProps;
  readonly draft: Draft;
  readonly change: (patch: Partial<Draft>) => void;
  readonly send: () => void;
  readonly blocked: boolean;
  readonly busy: boolean;
}

const TOOLS = [
  { id: "link", label: "Attach link", Icon: LinkIcon },
  { id: "file", label: "Attach text file", Icon: FileTextIcon },
  { id: "chart", label: "Attach chart", Icon: ChartLineIcon },
  { id: "request", label: "Request approval", Icon: HandIcon },
] as const;

function ToolButtons({
  to,
  draft,
  busy,
  setTool,
}: {
  readonly to: string[];
  readonly draft: Draft;
  readonly busy: boolean;
  readonly setTool: (id: Tool) => void;
}) {
  return (
    <>
      {TOOLS.map(({ id, label, Icon }) => (
        <Button
          key={id}
          size="icon-sm"
          variant="ghost"
          aria-label={label}
          title={label}
          disabled={
            busy ||
            (id === "request"
              ? to.length === 0 || Boolean(draft.request)
              : draft.attachments.length >= 12)
          }
          onClick={() => {
            setTool(id);
          }}
        >
          <Icon />
        </Button>
      ))}
    </>
  );
}

function Tools({ props: { reader, to }, change, draft, send, busy, blocked }: Editor) {
  const [tool, setTool] = useState<Tool>();
  const attach = (attachment: InboxAttachment) => {
    change({ attachments: [...draft.attachments, attachment] });
    setTool(undefined);
  };
  return (
    <div className="flex items-center gap-0.5 text-fg-2">
      <ToolButtons {...{ to, draft, busy, setTool }} />
      <Button
        size="sm"
        disabled={busy || blocked || !draft.text.trim()}
        className="ml-auto rounded-full"
        onClick={send}
      >
        {busy ? "Sending…" : "Send"} <ArrowUpIcon />
      </Button>
      <Dialog
        open={Boolean(tool)}
        onOpenChange={(open) => {
          if (!open) {
            setTool(undefined);
          }
        }}
      >
        <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto">
          {tool === "chart" ? <AttachChart reader={reader} add={attach} /> : null}
          {tool === "link" ? <AttachLink add={attach} /> : null}
          {tool === "file" ? <AttachFile add={attach} /> : null}
          {tool === "request" ? (
            <AttachRequest
              to={to}
              reader={reader}
              add={(request) => {
                change({ request });
                setTool(undefined);
              }}
            />
          ) : null}
        </DialogContent>
      </Dialog>
    </div>
  );
}

function suggestions(text: string, reader: Reader) {
  const partial = /(?:^|\s)@([\w-]*)$/.exec(text);
  const handles = ["@Dipper", ...reader.directory.people.map((p) => p.handle)];
  return partial
    ? handles
        .filter((h) =>
          h
            .slice(1)
            .toLowerCase()
            .startsWith(partial[1]?.toLowerCase() ?? ""),
        )
        .slice(0, 8)
    : [];
}

function Input({ props: { reader, item }, draft, change, send, busy }: Editor) {
  const field = useRef<HTMLTextAreaElement>(null);
  const matches = suggestions(draft.text, reader);
  const add = (handle: string) => {
    change({ text: `${draft.text.slice(0, draft.text.lastIndexOf("@")) + handle} ` });
    field.current?.focus();
  };
  return (
    <>
      <textarea
        ref={field}
        aria-label={item ? "Reply" : "Message"}
        value={draft.text}
        disabled={busy}
        placeholder={item ? "Reply or ask @Dipper…" : "Write a message…"}
        rows={item ? 2 : 5}
        maxLength={20000}
        className="block max-h-44 min-h-12 w-full resize-y px-1 py-1.5 text-[14px] leading-5 outline-none"
        onChange={(e) => {
          change({ text: e.target.value });
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && !e.nativeEvent.isComposing) {
            e.preventDefault();
            if (draft.text.trim()) {
              send();
            }
          }
        }}
      />
      {matches.length ? (
        <div className="flex flex-wrap items-center gap-1 py-1 text-fg-2">
          <AtSignIcon className="size-4" />
          {matches.map((handle) => (
            <Button
              key={handle}
              size="xs"
              variant="ghost"
              onClick={() => {
                add(handle);
              }}
            >
              {handle}
            </Button>
          ))}
        </div>
      ) : null}
    </>
  );
}

function inputOf(
  { item, to, subject }: ComposeProps,
  { text, attachments, request }: Draft,
): InboxSend {
  return {
    to,
    text: text.trim(),
    ...(item ? { id: item.id } : {}),
    ...(subject !== undefined && subject.trim().length > 0 ? { subject: subject.trim() } : {}),
    ...(attachments.length ? { attachments } : {}),
    ...(request ? { request } : {}),
  };
}

function Include({
  props,
  outside,
  accept,
  cancel,
}: {
  readonly props: ComposeProps;
  readonly outside: string[];
  readonly accept: (added: string[]) => void;
  readonly cancel: () => void;
}) {
  const { reader, item, onSent, onInclude } = props;
  if (item) {
    return (
      <AddPeople
        reader={reader}
        item={item}
        named={outside}
        onCancel={cancel}
        onAdded={(updated, added) => {
          if (added) {
            accept(added);
          }
          cancel();
          onSent(updated);
        }}
      />
    );
  }
  return (
    <div className="flex flex-wrap items-center gap-2 text-[13px]">
      Add {listed(outside)} to the recipients?
      <Button
        size="xs"
        variant="outline"
        onClick={() => {
          onInclude?.(outside);
          cancel();
        }}
      >
        Add
      </Button>
      <Button size="xs" variant="ghost" onClick={cancel}>
        Cancel
      </Button>
    </div>
  );
}

function changedAudience(draft: Draft, to: string[]) {
  const original = draft.audience;
  return original ? to.filter((person) => !original.includes(person)) : [];
}

function startDraft(draft: Draft, patch: Partial<Draft>, to: string[] | undefined) {
  const next = { ...draft, ...patch };
  if (!next.text && !next.request && !next.attachments.length) {
    return EMPTY;
  }
  return { ...next, audience: next.audience ?? to };
}

function ReviewRecipients({
  joined,
  missing,
  accept,
}: {
  readonly joined: string[];
  readonly missing: boolean;
  readonly accept: () => void;
}) {
  return (
    <>
      {joined.length ? (
        <div role="status" className="flex flex-wrap items-center gap-2 text-[13px] wrap-anywhere">
          {listed(joined)} joined while you were writing. They’ll also see your reply.
          <Button size="xs" variant="outline" onClick={accept}>
            Include new recipients
          </Button>
        </div>
      ) : null}
      {missing ? (
        <p className="text-[13px] text-warning">
          Add the person who should answer or remove the request.
        </p>
      ) : null}
    </>
  );
}

async function submitDraft(props: ComposeProps, draft: Draft) {
  const { reader, item, onSent } = props;
  const deliver = async () => reader.api.inboxSend(inputOf(props, draft));
  return item
    ? withReview(
        reader,
        item,
        onSent,
        deliver,
        "The thread changed. Review the latest messages before sending your reply.",
      )
    : deliver();
}

export function Composer(props: ComposeProps): ReactNode {
  const { reader, to, onSent } = props;
  const [draft, setDraft] = useState<Draft>(EMPTY);
  const [asking, setAsking] = useState(false);
  const outside = outsideThread(draft.text, reader.directory, [reader.me, ...to]).map(
    ({ email }) => email,
  );
  const { busy, problem, run, clear } = useAction({ again: true });
  const change = (patch: Partial<Draft>) => {
    setAsking(false);
    setDraft(startDraft(draft, patch, props.item ? to : undefined));
    clear();
  };
  const joined = changedAudience(draft, to);
  const missing = draft.request !== undefined && !to.includes(draft.request.to);
  const blocked = missing || joined.length > 0;
  const send = () => {
    if (blocked || busy) {
      return;
    }
    if (outside.length) {
      setAsking(true);
      return;
    }
    run(async () => {
      const result = await submitDraft(props, draft);
      setAsking(false);
      setDraft(EMPTY);
      onSent(result);
    });
  };
  const editor = { props, draft, change, send, busy, blocked };
  return (
    <div className="grid min-w-0 grid-cols-1 gap-2">
      <ReviewRecipients
        {...{ joined, missing }}
        accept={() => {
          change({ audience: to });
        }}
      />
      <Extras {...editor} />
      <div className="rounded-2xl border border-line-strong bg-card px-3 py-2 shadow-card focus-within:ring-2 focus-within:ring-ring">
        <Input {...editor} />
        <Tools {...editor} />
      </div>
      <Problem text={joined.length ? undefined : problem} />
      {asking && outside.length > 0 ? (
        <Include
          {...{ props, outside }}
          accept={(added) => {
            change({ audience: [...to, ...added] });
          }}
          cancel={() => {
            setAsking(false);
          }}
        />
      ) : null}
    </div>
  );
}

export function Reply({ reader, item, update }: SharedProps): ReactNode {
  const to = item.participants.filter((p) => p !== reader.me);
  return (
    <footer className="max-h-[44dvh] shrink-0 overflow-y-auto bg-background px-4 py-3 sm:px-6 sm:py-4">
      <div className={COLUMN}>
        <Composer reader={reader} to={to} item={item} onSent={update} />
      </div>
    </footer>
  );
}
