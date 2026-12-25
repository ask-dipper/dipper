import type { ReactNode } from "react";
import type { InboxAnswer, InboxItem, InboxMessage, InboxRequest } from "@dipper/core/browser";
import { Button } from "../../../vendor/shadcn/button.tsx";
import { cn } from "../../../vendor/shadcn/utils.ts";
import { usePageChat } from "../../page-chat.ts";
import { useAction } from "../../data/action.ts";
import { Problem } from "../../states/problem.tsx";
import { COLUMN, who, withReview, type Reader, type Update } from "./model.ts";

const STATUS: Record<InboxRequest["state"], (person: string) => string> = {
  pending: (person) => `Waiting for ${person}`,
  changed: (person) => `Target changed · Needs another review from ${person}`,
  accepted: (person) => `Taken by ${person}`,
  declined: (person) => `Declined by ${person}`,
  allowed: (person) => `Approved by ${person} · Running`,
  stopped: () => "Cancelled",
  stuck: (person) => `Approved by ${person} · Waiting for an admin`,
  uncertain: (person) => `Approved by ${person} · Check what ran`,
  failed: (person) => `Approved by ${person} · Failed`,
  succeeded: (person) => `Approved by ${person}`,
};

function waiting({ state }: InboxRequest): boolean {
  return state === "pending" || state === "changed";
}

export function pendingFor(item: InboxItem, me: string): InboxMessage | undefined {
  return item.messages.find(({ request }) => request?.to === me && waiting(request));
}

function requestDetails(request: InboxRequest, text: string) {
  if (request.investigation === undefined) {
    return <CommandDetail request={request} />;
  }
  if (request.investigation === text) {
    return null;
  }
  return <p className="text-[14px] wrap-anywhere whitespace-pre-wrap">{request.investigation}</p>;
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
  const person = requestRecipient(reader, to);
  const privateChat = request.investigation !== undefined && state === "succeeded";
  const heading = privateChat
    ? `${to === reader.me ? "You" : person} asked Dipper privately`
    : STATUS[state](to === reader.me ? "you" : person);
  const warn = ["failed", "uncertain", "changed", "stuck"].includes(state);
  return (
    <section aria-label="Request" className="grid gap-2 rounded-control bg-background px-4 py-3">
      <p className={cn("text-[13px] font-semibold", warn ? "text-warning" : "text-fg-2")}>
        {heading}
      </p>
      {requestDetails(request, text)}
      {!privateChat && result !== undefined ? (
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
          Open private chat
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

interface QuestionProps {
  readonly asker: string;
  readonly source: string;
  readonly busy: boolean;
  readonly answer: (decision: InboxAnswer["decision"]) => void;
}

function TakeQuestion({ asker, source, busy, answer }: QuestionProps) {
  const chat = usePageChat();
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <h3 className="text-[14px] font-semibold wrap-anywhere">
          <a href={`#${source}`} className="hover:underline">
            Request from {asker}
          </a>
        </h3>
        <p className="text-xs text-fg-2">
          Everyone here sees your decision.{chat ? " Dipper’s findings stay private." : null}
        </p>
      </div>
      <div className="flex flex-wrap items-center gap-1 sm:gap-2">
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
            aria-label="Ask Dipper privately"
            disabled={busy}
            onClick={() => {
              answer("allow");
            }}
          >
            Ask Dipper<span className="hidden sm:contents"> privately</span>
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
    </>
  );
}

/** The server's description includes the exact command after its human-readable
 * target and plan. Keep those inputs available without repeating the whole request. */
function CommandDetail({ request }: { readonly request: InboxRequest }) {
  const lines = request.description.split("\n");
  const only = request.commands?.length === 1 ? request.commands[0] : undefined;
  const input = lines.at(-1);
  const concise =
    only !== undefined &&
    lines.length > 1 &&
    ["pin.add", "pin.remove", "load.history.start"].includes(only.command) &&
    input?.startsWith(`${only.command} {`) === true;
  return (
    <div className="min-h-0 overflow-y-auto text-[13px] wrap-anywhere text-fg-2">
      <p className="whitespace-pre-wrap">
        {concise ? lines.slice(0, -1).join("\n") : request.description}
      </p>
      {concise ? (
        <details>
          <summary className="cursor-pointer py-1 text-xs hover:text-fg">Exact command</summary>
          <code className="text-xs whitespace-pre-wrap">{input}</code>
        </details>
      ) : null}
    </div>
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
      <CommandDetail request={request} />
      <div className="flex shrink-0 flex-wrap items-center gap-2">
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

/** The area under the conversation, for what only this person can answer. */
function Panel({ children }: { readonly children: ReactNode }) {
  return (
    <div className="shrink-0 border-t bg-background px-4 py-3 sm:px-5 [@media(max-height:450px)]:py-1.5">
      <div
        className={`${COLUMN} flex max-h-[42dvh] flex-col gap-2 overflow-y-auto [@media(max-height:450px)]:gap-1`}
      >
        {children}
      </div>
    </div>
  );
}

/** Asks the person who allowed a change that was cut off whether it ran, once they have looked. */
function Settle({ run, item, reader, update }: SharedProps & { readonly run: string }) {
  const action = useAction({ again: true });
  const settle = (happened: boolean) => {
    action.run(async () => {
      await reader.api.runSettle(run, happened);
      update(await reader.api.inboxGet(item.id));
    });
  };
  const choice = (label: string, happened: boolean) => (
    <Button
      size="sm"
      variant="outline"
      disabled={action.busy}
      onClick={() => {
        settle(happened);
      }}
    >
      {label}
    </Button>
  );
  return (
    <Panel>
      <h3 className="text-[14px] font-semibold">Dipper was cut off. Did it run?</h3>
      <div className="flex shrink-0 flex-wrap items-center gap-2">
        {choice("It ran", true)}
        {choice("It didn’t run", false)}
        <span className="text-xs text-fg-2">Check first. Everyone here sees your answer.</span>
      </div>
      <Problem text={action.problem} />
    </Panel>
  );
}

/** The run of the latest request this person allowed whose outcome nobody knows. */
const cutOff = (item: InboxItem, me: string): string | undefined =>
  item.messages.findLast(({ request }) => request?.to === me && request.state === "uncertain")
    ?.request?.run;

export function Answer(props: SharedProps): ReactNode {
  const { item, reader } = props;
  const action = useAction({ again: true });
  const chat = usePageChat();
  const open = pendingFor(item, reader.me);
  if (!open?.request) {
    const run = cutOff(item, reader.me);
    return run === undefined ? null : <Settle {...props} run={run} />;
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
    <Panel>
      {open.request.investigation !== undefined ? (
        <TakeQuestion
          asker={who(open.author, reader.me)}
          source={open.id}
          busy={action.busy}
          answer={answer}
        />
      ) : (
        <ReviewChanges request={open.request} busy={action.busy} answer={answer} />
      )}
      <Problem text={action.problem} />
    </Panel>
  );
}
