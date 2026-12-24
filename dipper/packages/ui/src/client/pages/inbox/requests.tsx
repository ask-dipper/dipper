import type { ReactNode } from "react";
import type { InboxItem, InboxRequest } from "@dipper/core/browser";
import { Button } from "../../../vendor/shadcn/button.tsx";
import { cn } from "../../../vendor/shadcn/utils.ts";
import { usePageChat } from "../../page-chat.ts";
import { useAction } from "../../data/action.ts";
import { Problem } from "../../states/problem.tsx";
import { COLUMN, withReview, type Reader, type Update } from "./model.ts";

const STATUS: Record<InboxRequest["state"], string> = {
  pending: "Waiting for",
  changed: "Target changed · Needs another review from",
  declined: "Declined by",
  uncertain: "Approved · Check what ran",
  failed: "Approved · Failed",
  succeeded: "Approved by",
};

function waiting({ state }: InboxRequest): boolean {
  return state === "pending" || state === "changed";
}

export function Receipt({ request }: { readonly request: InboxRequest }): ReactNode {
  const { description, state, to, result, investigationConversation } = request;
  const chat = usePageChat();
  const warn = state === "failed" || state === "uncertain" || state === "changed";
  return (
    <section aria-label="Request" className="grid gap-2 rounded-control bg-background px-4 py-3">
      <p className={cn("text-[13px] font-semibold", warn ? "text-warning" : "text-fg-2")}>
        {STATUS[state]} {to}
      </p>
      <p className="text-[14px] wrap-anywhere whitespace-pre-wrap">{description}</p>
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
  decision: "allow" | "decline",
) {
  const changed = await withReview(
    reader,
    item,
    update,
    async () => reader.api.inboxAnswer({ id: item.id, version: item.version, message, decision }),
    "The thread changed. Review the latest request before answering.",
  );
  update(changed);
}

export function Answer(props: SharedProps): ReactNode {
  const { item, reader } = props;
  const action = useAction({ again: true });
  const open = item.messages.find(({ request }) => request?.to === reader.me && waiting(request));
  if (!open?.request) {
    return null;
  }
  const answer = (decision: "allow" | "decline") => {
    action.run(async () => submitDecision(props, open.id, decision));
  };
  return (
    <div className="max-h-[35dvh] shrink-0 overflow-y-auto border-t bg-background px-5 py-4">
      <div className={`${COLUMN} flex flex-col gap-2.5`}>
        <h3 className="text-[14px] font-semibold">
          {open.request.state === "changed"
            ? "The target changed. Check it again."
            : "Allow this request?"}
        </h3>
        <p className="text-[13px] wrap-anywhere whitespace-pre-wrap text-fg-2">
          {open.request.description}
        </p>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            size="sm"
            disabled={action.busy || open.request.target === ""}
            onClick={() => {
              answer("allow");
            }}
          >
            {action.busy ? "Saving…" : "Allow"}
          </Button>
          <Button
            size="sm"
            variant="outline"
            disabled={action.busy}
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
        <Problem text={action.problem} />
      </div>
    </div>
  );
}
