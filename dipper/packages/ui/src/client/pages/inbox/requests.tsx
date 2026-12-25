import type { ReactNode } from "react";
import type { InboxAnswer, InboxItem, InboxMessage, InboxRequest } from "@dipper/core/browser";
import { Button } from "../../../vendor/shadcn/button.tsx";
import { cn } from "../../../vendor/shadcn/utils.ts";

import { useAction } from "../../data/action.ts";
import { Problem } from "../../states/problem.tsx";
import { COLUMN, who, withReview, type Reader, type Update } from "./model.ts";

const STATUS: Record<InboxRequest["state"], (person: string) => string> = {
  pending: (person) => `Waiting for ${person}`,
  changed: (person) => `Target changed · Needs another review from ${person}`,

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

export function Receipt({
  request,
  reader,
}: {
  readonly request: InboxRequest;
  readonly reader: Reader;
}): ReactNode {
  const { state, to, result } = request;
  const heading = STATUS[state](to === reader.me ? "you" : who(to, reader.me));
  const warn = ["failed", "uncertain", "changed", "stuck"].includes(state);
  return (
    <section aria-label="Request" className="grid gap-2 rounded-control bg-background px-4 py-3">
      <p className={cn("text-label font-semibold", warn ? "text-warning" : "text-fg-2")}>
        {heading}
      </p>
      <CommandDetail request={request} />
      {result !== undefined ? (
        <p className="text-label wrap-anywhere whitespace-pre-wrap">{result}</p>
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

  decision: InboxAnswer["decision"],
) {
  const changed = await withReview(
    reader,
    item,
    update,
    async () => reader.api.inboxAnswer({ id: item.id, version: item.version, decision }),
    "The request changed. Review the latest request before answering.",
  );
  update(changed);
}
/** The server's description includes the exact command after its human-readable
 * target and plan. Keep those inputs available without repeating the whole request. */
function CommandDetail({ request }: { readonly request: InboxRequest }) {
  const lines = request.description.split("\n");
  const only = request.commands.length === 1 ? request.commands[0] : undefined;
  const input = lines.at(-1);
  const concise =
    only !== undefined &&
    lines.length > 1 &&
    ["pin.add", "pin.remove", "load.history.start"].includes(only.command) &&
    input?.startsWith(`${only.command} {`) === true;
  return (
    <div className="min-h-0 overflow-y-auto text-label wrap-anywhere text-fg-2">
      <p className="whitespace-pre-wrap">
        {concise ? lines.slice(0, -1).join("\n") : request.description}
      </p>
      {concise ? (
        <details>
          <summary className="cursor-pointer py-1 text-caption hover:text-foreground">
            Exact command
          </summary>
          <code className="text-caption whitespace-pre-wrap">{input}</code>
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
      <h3 className="text-body font-semibold">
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
        <span className="text-caption text-fg-2">
          Runs with your access. The requester sees the outcome.
        </span>
      </div>
    </>
  );
}

/** The decision panel, for what only this person can answer. */
function Panel({ children }: { readonly children: ReactNode }) {
  return (
    <div className="rounded-control bg-background px-4 py-4">
      <div className={`${COLUMN} flex flex-col gap-3 [@media(max-height:450px)]:gap-1`}>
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
      <h3 className="text-body font-semibold">Dipper was cut off. Did it run?</h3>
      <div className="flex shrink-0 flex-wrap items-center gap-2">
        {choice("It ran", true)}
        {choice("It didn’t run", false)}
        <span className="text-caption text-fg-2">Check first. The requester sees your answer.</span>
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

  const open = pendingFor(item, reader.me);
  if (!open?.request) {
    const run = cutOff(item, reader.me);
    return run === undefined ? null : <Settle {...props} run={run} />;
  }
  const answer = (decision: InboxAnswer["decision"]) => {
    action.run(async () => {
      await submitDecision(props, decision);
    });
  };
  return (
    <Panel>
      <ReviewChanges request={open.request} busy={action.busy} answer={answer} />
      <Problem text={action.problem} />
    </Panel>
  );
}
