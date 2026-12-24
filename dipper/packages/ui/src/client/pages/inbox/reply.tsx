import type { ReactNode } from "react";
import { outsideThread, proposalText, type InboxItem, type InboxSend } from "@dipper/core/browser";
import { ArrowUpIcon, XIcon } from "lucide-react";
import { useState } from "react";
import { Button } from "../../../vendor/shadcn/button.tsx";
import { Dialog, DialogContent } from "../../../vendor/shadcn/dialog.tsx";
import { useAction } from "../../data/action.ts";
import { Problem } from "../../states/problem.tsx";
import { Attachments, Paperclip, readFile } from "./compose-attachments.tsx";
import { AttachRequest, type Action } from "./compose-request.tsx";
import { missingNames, nameChoice, ResolveName, UnknownMention } from "./unknown-mention.tsx";
import { EMPTY, type Draft } from "./drafts.ts";
import { requestFrom } from "./intent.ts";
import { MentionField } from "./mention-picker.tsx";
import { COLUMN, withReview, type Reader, type Update } from "./model.ts";
import { Include, DeliveryHint, ReviewRecipients } from "./people.tsx";
import type { SharedProps } from "./requests.tsx";

interface ComposeProps {
  readonly reader: Reader;
  readonly to: string[];
  readonly item?: InboxItem;
  readonly subject?: string;
  readonly pending?: boolean;
  readonly onSent: Update;
}

interface Editor {
  readonly props: ComposeProps;
  readonly draft: Draft;
  readonly change: (patch: Partial<Draft>) => void;
  readonly send: () => void;
  readonly busy: boolean;
  readonly blocked: boolean;
}

function RequestPreview({ props: { reader }, draft, change, busy }: Editor) {
  const { request } = draft;
  if (!request) {
    return null;
  }
  const person = reader.directory.people.find((p) => p.email === request.to);
  const inferred = request.investigation !== undefined;
  const label = inferred ? "Send as a regular message" : "Remove request";
  return (
    <div className="flex min-w-0 items-center justify-between gap-2 rounded-control bg-brand-tint px-3 py-1.5 text-[13px]">
      <div role="status" className="flex min-w-0 flex-wrap gap-x-2 wrap-anywhere">
        {inferred ? (
          <>
            <span className="font-medium text-brand-strong">
              Request for {person?.handle ?? request.to}
            </span>
            <span className="self-center text-xs text-fg-2">Also sends email if enabled</span>
          </>
        ) : (
          <span className="whitespace-pre-wrap">{proposalText(request)}</span>
        )}
      </div>
      <Button
        size="icon-xs"
        variant="ghost"
        disabled={busy}
        aria-label={label}
        title={label}
        onClick={() => {
          change({ request: undefined, dismissed: request.to });
        }}
      >
        <XIcon />
      </Button>
    </div>
  );
}

function defaultText({ text, attachments, request }: Draft) {
  if (text.trim()) {
    return text.trim();
  }
  if (request) {
    return "Please review this request.";
  }
  if (attachments.length > 1) {
    return "Shared attachments";
  }
  return attachments[0]?.kind === "chart" ? "Shared a chart" : "Shared a file";
}

function useFiles({ draft, change, busy }: Editor) {
  const [problem, setProblem] = useState<string>();
  const [reading, setReading] = useState(false);
  const disabled = busy || reading;
  const files = (list: File[]) => {
    if (disabled || !list.length) {
      return;
    }
    if (list.length + draft.attachments.length > 12) {
      setProblem("Attach up to 12 items per message.");
      return;
    }
    setProblem(undefined);
    change({});
    setReading(true);
    void Promise.all(list.map(readFile))
      .then((items) => {
        change({ attachments: [...draft.attachments, ...items] });
      })
      .catch((error: unknown) => {
        setProblem(error instanceof Error ? error.message : "Couldn’t read this file.");
      })
      .finally(() => {
        setReading(false);
      });
  };

  return { problem, disabled, files };
}

interface CommandDraft {
  readonly action: Action;
  readonly text: string;
}

function Typing({
  props: { reader, item, to },
  draft,
  change,
  busy,
  blocked,
  send,
  disabled,
  files,
  setAction,
}: Editor & {
  readonly disabled: boolean;
  readonly files: (list: File[]) => void;
  readonly setAction: (action: CommandDraft) => void;
}) {
  const allowChart = draft.attachments.length < 12;
  return (
    <div className="sticky bottom-0 grid min-w-0 grid-cols-[auto_minmax(0,1fr)_auto] items-end gap-x-1 bg-card">
      <div className="col-start-1 row-start-2">
        <Paperclip disabled={disabled || !allowChart} attach={files} />
      </div>
      <MentionField
        reader={reader}
        to={to}
        reply={Boolean(item)}
        text={draft.text}
        busy={disabled}
        allowChart={allowChart}
        allowRequest={to.length > 0 && !draft.request}
        send={send}
        files={files}
        request={(kind, text) => {
          setAction({ action: kind, text });
        }}
        change={(text, chart) => {
          change(chart ? { text, attachments: [...draft.attachments, chart] } : { text });
        }}
      />
      <Button
        size="icon"
        className="col-start-3 row-start-2 rounded-full"
        aria-label={busy ? "Sending…" : "Send"}
        title="Send"
        disabled={disabled || blocked}
        onClick={send}
      >
        <ArrowUpIcon className="size-[18px]" />
      </Button>
    </div>
  );
}

function EditorBox(editor: Editor) {
  const { props, change, draft } = editor;
  const [action, setAction] = useState<CommandDraft>();
  const { problem, disabled, files } = useFiles(editor);
  const typing = <Typing {...editor} {...{ disabled, files, setAction }} />;
  return (
    <>
      <div
        className="grid min-w-0 gap-1 rounded-2xl border border-line-strong bg-card p-2 shadow-card focus-within:ring-2 focus-within:ring-ring"
        onDragOver={(e) => {
          if (e.dataTransfer.types.includes("Files")) {
            e.preventDefault();
          }
        }}
        onDrop={(e) => {
          if (e.dataTransfer.files.length) {
            e.preventDefault();
            files(Array.from(e.dataTransfer.files));
          }
        }}
      >
        {!props.item ? typing : null}
        <RequestPreview {...editor} busy={disabled} />
        <Attachments
          reader={props.reader}
          attachments={draft.attachments}
          disabled={disabled}
          change={(attachments) => {
            change({ attachments });
          }}
        />
        {props.item ? typing : null}
      </div>
      <Problem text={problem} />
      <Dialog
        open={Boolean(action)}
        onOpenChange={(open) => {
          if (!open) {
            setAction(undefined);
          }
        }}
      >
        <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto">
          {action ? (
            <AttachRequest
              to={props.to}
              reader={props.reader}
              action={action.action}
              text={action.text}
              add={(request) => {
                change({ text: action.text, request });
                setAction(undefined);
              }}
            />
          ) : null}
        </DialogContent>
      </Dialog>
    </>
  );
}

function inputOf({ item, to, subject }: ComposeProps, draft: Draft): InboxSend {
  const { attachments, request } = draft;
  return {
    to,
    text: defaultText(draft),
    ...(item ? { id: item.id } : {}),
    ...(subject !== undefined && subject.trim().length > 0 ? { subject: subject.trim() } : {}),
    ...(attachments.length ? { attachments } : {}),
    ...(request ? { request } : {}),
  };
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

function messageFor(draft: Draft, reader: Reader) {
  const kept = draft.kept ?? [];
  const choice = nameChoice(draft.text, reader.directory, kept);
  const unknown = missingNames(draft.text, reader.directory, kept);
  const unresolved = Boolean(choice) || unknown.length > 0;
  const inferred = unresolved ? undefined : requestFrom(draft.text, reader.directory, reader.me);
  const request = draft.request ?? (inferred?.to === draft.dismissed ? undefined : inferred);
  const outgoing = { ...draft, request };
  const empty = !draft.text.trim() && !request && !draft.attachments.length;
  return { outgoing, empty, choice, unknown, unresolved };
}

function needsHint(props: ComposeProps, empty: boolean, unresolved: boolean) {
  return !empty && !unresolved && !props.item && props.pending !== true;
}

function useDraft(props: ComposeProps) {
  const { reader, to, onSent } = props;
  const {
    draft,
    save,
    sending: busy,
    send: submit,
  } = reader.drafts.useMessage(props.item?.id ?? "new");
  const [asking, setAsking] = useState(false);
  const outside = outsideThread(draft.text, reader.directory, [reader.me, ...to]).map(
    ({ email }) => email,
  );
  const { problem, run, clear } = useAction({ again: true });
  const change = (patch: Partial<Draft>) => {
    setAsking(false);
    save(startDraft(draft, patch, props.item ? to : undefined));
    clear();
  };
  const joined = changedAudience(draft, to);
  const missing = draft.request !== undefined && !to.includes(draft.request.to);
  const { outgoing, empty, choice, unknown, unresolved } = messageFor(draft, reader);
  const blocked = empty || missing || unresolved || joined.length > 0 || Boolean(props.pending);
  const deliver = (recipients: string[]) => {
    run(async () =>
      submit(async () => {
        const result = await submitDraft({ ...props, to: recipients }, outgoing);
        setAsking(false);
        onSent(result);
      }),
    );
  };
  const send = () => {
    if (blocked || busy) {
      return;
    }
    if (outside.length) {
      setAsking(true);
    } else {
      deliver(to);
    }
  };
  const editor = { props, draft: outgoing, change, send, busy, blocked };
  return {
    editor,
    joined,
    missing,
    unknown,
    choice,
    problem,
    asking,
    outside,
    deliver,
    setAsking,
    hint: needsHint(props, empty, unresolved),
  };
}

function ResolveRecipients({
  editor,
  choice,
  unknown,
}: Pick<ReturnType<typeof useDraft>, "editor" | "choice" | "unknown">) {
  const { change } = editor;
  const replace = (text: string) => {
    change({ text });
  };
  const keep = (names: string[]) => {
    change({ kept: [...(editor.draft.kept ?? []), ...names] });
  };
  return choice ? (
    <ResolveName choice={choice} text={editor.draft.text} replace={replace} keep={keep} />
  ) : (
    <UnknownMention
      missing={unknown}
      text={editor.draft.text}
      directory={editor.props.reader.directory}
      replace={replace}
      keep={() => {
        keep(unknown);
      }}
    />
  );
}

export function Composer(props: ComposeProps): ReactNode {
  const {
    editor,
    joined,
    missing,
    unknown,
    choice,
    problem,
    asking,
    outside,
    deliver,
    setAsking,
    hint,
  } = useDraft(props);
  const { to } = props;
  const { change, busy } = editor;
  return (
    <div className="group/composer grid min-w-0 grid-cols-1 gap-2">
      <ReviewRecipients
        {...{ joined, missing }}
        accept={() => {
          change({ audience: to });
        }}
      />
      <EditorBox {...editor} />
      <ResolveRecipients {...{ editor, choice, unknown }} />
      <Problem text={joined.length ? undefined : problem} />
      {asking && outside.length > 0 && !editor.blocked ? (
        <Include
          {...{ props, outside, busy }}
          confirm={() => {
            deliver([...to, ...outside]);
          }}
          accept={(added) => {
            change({ audience: [...to, ...added] });
          }}
          cancel={() => {
            setAsking(false);
          }}
        />
      ) : hint ? (
        <DeliveryHint to={to} outside={outside} />
      ) : null}
    </div>
  );
}

export function Reply({ reader, item, update }: SharedProps): ReactNode {
  const to = item.participants.filter((p) => p !== reader.me);
  return (
    <footer className="max-h-[48dvh] shrink-0 overflow-y-auto bg-background px-4 py-3 sm:px-6 sm:py-4 [@media(max-height:450px)]:py-1.5">
      <div className={COLUMN}>
        <Composer reader={reader} to={to} item={item} onSent={update} />
      </div>
    </footer>
  );
}
