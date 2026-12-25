import type { ReactNode } from "react";
import { messageParts, type InboxMessage } from "@dipper/core/browser";
import { SparklesIcon } from "lucide-react";
import { useFollowReplies } from "../../components/use-follow-replies.ts";
import { When } from "../../components/as-of-time.tsx";
import { Handles } from "../../components/handles.tsx";
import { cn } from "../../../vendor/shadcn/utils.ts";
import { Link, useHash } from "../../navigation/router.tsx";
import { Attachment } from "./attachments.tsx";
import { COLUMN, who, type Reader } from "./model.ts";
import { Audience } from "./audience.tsx";
import { Reply } from "./reply.tsx";
import { Receipt, Answer, pendingFor, type SharedProps } from "./requests.tsx";

function MessageText({ message }: { readonly message: InboxMessage }) {
  const { text, attachments, author } = message;
  if (author === "Dipper" && attachments?.[0]?.kind === "chart") {
    return null;
  }
  return (
    <p className="text-[14.5px] leading-[1.6] wrap-anywhere whitespace-pre-wrap">
      <InlineText text={text} />
    </p>
  );
}

function InlineText({ text }: { readonly text: string }) {
  return messageParts(text).map(({ text: part, href, address }, index) => {
    if (href === undefined) {
      return address === true ? part : <Handles key={String(index)} text={part} />;
    }
    return (
      <Link
        key={String(index)}
        href={href}
        target={href.startsWith("/") ? "_self" : "_blank"}
        rel="noopener noreferrer"
        className="text-brand-strong underline underline-offset-2 hover:no-underline"
      >
        {part}
      </Link>
    );
  });
}

function needsReceipt({ request, text }: InboxMessage, active: boolean) {
  if (!active) {
    return true;
  }
  return request?.investigation !== undefined && request.investigation !== text;
}

function Message({
  message,
  reader,
  thread,
  active,
}: {
  readonly active: boolean;
  readonly message: InboxMessage;
  readonly reader: Reader;
  readonly thread: string;
}) {
  const { id, author, at, text, attachments, request, routine } = message;
  const { me, clock, api } = reader;
  const dipper = author === "Dipper";
  return (
    <article
      id={id}
      className="flex min-w-0 scroll-my-5 gap-3 rounded-control target:bg-brand-tint"
    >
      <span
        id={`sender-${id}`}
        aria-hidden
        className={cn(
          "flex size-7 shrink-0 items-center justify-center text-[12px] font-semibold",
          dipper
            ? "rounded-lg bg-sunken text-fg-2"
            : "rounded-full bg-brand-tint text-brand-strong",
        )}
      >
        {dipper ? <SparklesIcon className="size-4" /> : author.charAt(0).toUpperCase()}
      </span>
      <div className="flex min-w-0 flex-1 flex-col gap-2">
        <header className="flex flex-wrap items-center gap-2 text-[13px]">
          <span className="font-semibold wrap-anywhere" title={author}>
            {who(author, me)}
            {routine !== undefined ? " · Routine" : ""}
          </span>
          <span className="text-[12px] text-fg-3">
            <When at={at} clock={clock} />
          </span>
        </header>
        <MessageText message={message} />
        {attachments?.map((attachment, index) => (
          <Attachment key={String(index)} {...{ attachment, index, thread, api }} message={id} />
        ))}
        {request && needsReceipt(message, active) ? (
          <Receipt request={request} text={text} reader={reader} />
        ) : null}
        {message.email === "failed" ? (
          <p className="text-xs text-warning">Delivered in Inbox. The email couldn’t be sent.</p>
        ) : null}
      </div>
    </article>
  );
}

export function Shared(props: SharedProps): ReactNode {
  const { item, reader } = props;
  const { id, source, subject, participants, messages } = item;
  const active = pendingFor(item, reader.me);
  const hash = useHash();
  // Anchor on the author, so a tall request opens at the question, not its last line.
  const target = hash.slice(1) || (active ? `sender-${active.id}` : undefined);
  const { viewport, contents } = useFollowReplies(id, target);
  return (
    <>
      <div
        className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 pb-8 sm:px-8"
        ref={viewport}
      >
        <div ref={contents} className={`${COLUMN} flex flex-col gap-6`}>
          <header className="grid gap-1">
            <h2 className="text-[20px] leading-7 font-semibold tracking-tight text-balance wrap-anywhere">
              {subject}
            </h2>
            {participants.length <= 3 ? (
              <div className="min-w-0 text-[13px] wrap-anywhere text-fg-2">
                {participants.length === 1 ? (
                  "Only you"
                ) : (
                  <Audience
                    people={participants.map((person) => (person === reader.me ? "You" : person))}
                  />
                )}
              </div>
            ) : null}
          </header>
          {messages.map((message) => (
            <Message
              key={message.id}
              thread={id}
              active={message.id === active?.id}
              {...{ message, reader }}
            />
          ))}
        </div>
      </div>
      <Answer {...props} />
      {source === "message" ? (
        <Reply {...props} />
      ) : (
        <div className="border-t bg-background p-4 text-center text-[13px] text-fg-2">
          {source === "workflow" && "Dipper wrote this for a workflow."}
          {source === "order" && "Dipper wrote this about an order."}
          {source !== "workflow" && source !== "order" && "This report has no active chat."}
        </div>
      )}
    </>
  );
}
