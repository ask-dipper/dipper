import type { ReactNode } from "react";
import type { InboxAnswer, InboxItem, InboxRequest } from "@dipper/core/browser";
import { Button } from "../../../vendor/shadcn/button.tsx";
import { cn } from "../../../vendor/shadcn/utils.ts";
import { usePageChat } from "../../page-chat.ts";
import { useAction } from "../../data/action.ts";
import { Problem } from "../../states/problem.tsx";
import { COLUMN, who, withReview, type Reader, type Update } from "./model.ts";

const STATUS: Record<InboxRequest["state"], string> = {
  pending: "Waiting for",
  changed: "Target changed · Needs another review from",
  accepted: "Taken by",
  declined: "Declined by",
  uncertain: "Approved · Check what ran",
  failed: "Approved · Failed",
  succeeded: "Approved by",
};

function waiting({ state }: InboxRequest): boolean {
  return state === "pending" || state === "changed";
}

function requestDetails(request: InboxRequest, text: string) {
  return request.investigation === text
    ? undefined
    : (request.investigation ?? request.description);
}

function requestRecipient(reader: Reader, to: string) {
  return reader.directory.people.find((p) => p.email === to)?.handle ?? to;
}

export function Receipt({
  request,
  text,
  reader,
}: {
  readonly request: InboxRequest;
  readonly text: string;
  readonly reader: Reader;
}): ReactNode {
  const { state, to, result, investigationConversation } = request;
  const chat = usePageChat();
  if (request.investigation !== undefined && waiting(request) && to === reader.me) {
    return null;
  }
  const person = requestRecipient(reader, to);
  const details = requestDetails(request, text);
  const warn = ["failed", "uncertain", "changed"].includes(state);
  return (
    <section aria-label="Request" className="grid gap-2 rounded-control bg-background px-4 py-3">
      <p className={cn("text-[13px] font-semibold", warn ? "text-warning" : "text-fg-2")}>
        {STATUS[state]} {person}
      </p>
      {details !== undefined ? (
        <p className="text-[14px] wrap-anywhere whitespace-pre-wrap">{details}</p>
      ) : null}
      {result !== undefined ? (
        <p className="text-[13px] wrap-anywhere whitespace-pre-wrap">{result}</p>
      ) : null}
      {chat && investigationConversation !== undefined ? (
        <Button
          className="justify-self-start"
          variant="outline"
          size="sm"
          onClick={() => {
            chat.open(investigationConversation);
          }}
        >
          Open private investigation
        </Button>
      ) : null}
    </section>
  );
}

export interface SharedProps {
  readonly item: InboxItem;
  readonly reader: Reader;
  readonly update: Update;
}

async function submitDecision(
  { item, reader, update }: SharedProps,
  message: string,
  decision: InboxAnswer["decision"],
) {
  const changed = await withReview(
    reader,
    item,
    update,
    async () => reader.api.inboxAnswer({ id: item.id, version: item.version, message, decision }),
    "The thread changed. Review the latest request before answering.",
  );
  update(changed);
  return changed.messages.find((m) => m.id === message)?.request?.investigationConversation;
}

function TakeQuestion({
  asker,
  question,
  busy,
  answer,
}: {
  readonly asker: string;
  readonly question: string;
  readonly busy: boolean;
  readonly answer: (decision: InboxAnswer["decision"]) => void;
}) {
  const chat = usePageChat();
  return (
    <>
      <h3 className="text-[14px] font-semibold">Request from {asker}</h3>
      <p className="text-[13px] wrap-anywhere whitespace-pre-wrap text-fg-2">{question}</p>
      <div className="flex flex-wrap items-center gap-2">
        <Button
          size="sm"
          disabled={busy}
          onClick={() => {
            answer("accept");
          }}
        >
          I’ll take it
        </Button>
        {chat ? (
          <Button
            size="sm"
            variant="outline"
            disabled={busy}
            onClick={() => {
              answer("allow");
            }}
          >
            Ask Dipper privately
          </Button>
        ) : null}
        <Button
          size="sm"
          variant="ghost"
          disabled={busy}
          onClick={() => {
            answer("decline");
          }}
        >
          Decline
        </Button>
      </div>
      {chat ? (
        <p className="text-xs text-fg-2">
          Everyone sees your decision. Only you see Dipper’s findings until you share them.
        </p>
      ) : null}
    </>
  );
}

function ReviewChanges({
  request,
  busy,
  answer,
}: {
  readonly request: InboxRequest;
  readonly busy: boolean;
  readonly answer: (decision: InboxAnswer["decision"]) => void;
}) {
  return (
    <>
      <h3 className="text-[14px] font-semibold">
        {request.state === "changed"
          ? "The target changed. Check it again."
          : "Allow this request?"}
      </h3>
      <p className="text-[13px] wrap-anywhere whitespace-pre-wrap text-fg-2">
        {request.description}
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <Button
          size="sm"
          disabled={busy || request.target === ""}
          onClick={() => {
            answer("allow");
          }}
        >
          {busy ? "Saving…" : "Allow"}
        </Button>
        <Button
          size="sm"
          variant="outline"
          disabled={busy}
          onClick={() => {
            answer("decline");
          }}
        >
          Decline
        </Button>
        <span className="text-xs text-fg-2">
          Runs with your access. Everyone here sees the outcome.
        </span>
      </div>
    </>
  );
}

export function Answer(props: SharedProps): ReactNode {
  const { item, reader } = props;
  const action = useAction({ again: true });
  const chat = usePageChat();
  const open = item.messages.find(({ request }) => request?.to === reader.me && waiting(request));
  if (!open?.request) {
    return null;
  }
  const answer = (decision: InboxAnswer["decision"]) => {
    action.run(async () => {
      const privateId = await submitDecision(props, open.id, decision);
      if (privateId !== undefined) {
        chat?.open(privateId);
      }
    });
  };
  return (
    <div className="max-h-[35dvh] shrink-0 overflow-y-auto border-t bg-background px-5 py-4">
      <div className={`${COLUMN} flex flex-col gap-2.5`}>
        {open.request.investigation !== undefined ? (
          <TakeQuestion
            asker={who(open.author, reader.me)}
            question={open.request.investigation}
            busy={action.busy}
            answer={answer}
          />
        ) : (
          <ReviewChanges request={open.request} busy={action.busy} answer={answer} />
        )}
        <Problem text={action.problem} />
      </div>
    </div>
  );
}
