import { mentionTag, type Checklist } from "@dipper/core/browser";
import { ArrowRight, Download, MessageCircle } from "lucide-react";
import { useCallback, type ReactNode } from "react";
import { Button } from "../../../vendor/shadcn/button.tsx";
import { api } from "../../api.ts";
import { useAction } from "../../data/action.ts";
import { formatAsOf } from "../../data/as-of.ts";
import { useClock } from "../../data/clock.ts";
import { reportWrote } from "../../data/change-signal.ts";
import { Link, navigate } from "../../navigation/router.tsx";
import { usePageChat } from "../../page-chat.ts";
import { Problem } from "../../states/problem.tsx";
import { useCurrent } from "../../data/current.ts";
import { discoverPath } from "../../navigation/discover.ts";
import { collectionApi } from "./collection-api.ts";
import { ConfirmRemove } from "../../components/confirm-remove.tsx";
import { objectPath, contextPath, noteApi } from "../../context/notes-api.ts";
import { Result } from "./result.tsx";

function resume(list: Checklist) {
  const target = mentionTag({ words: list.title, kind: "context", id: list.id });
  return {
    text: `Resume ${target}. What can we work on next given my choices and outstanding requests?`,
  };
}

function ListLinks({ list }: { list: Checklist }) {
  const chat = usePageChat();
  const action = useAction();
  const clock = useClock(api);
  return (
    <div className="grid gap-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        {list.started && (
          <Link className="text-info hover:underline" href={discoverPath(list.template)}>
            Open template
          </Link>
        )}
        {list.started && chat && (
          <Button
            size="sm"
            variant="ghost"
            data-dipper-launch=""
            onClick={() => {
              chat.ask(resume(list));
            }}
          >
            <MessageCircle />
            Continue in chat
          </Button>
        )}
        <Button
          disabled={action.busy}
          className="ml-auto"
          size="sm"
          variant={list.started ? "secondary" : "default"}
          onClick={() => {
            action.run(async () => {
              const next = await collectionApi.start(list.template);
              reportWrote();
              navigate(discoverPath(next.id, true));
            });
          }}
        >
          {list.started || list.copies.length > 0 ? "Start another copy" : "Start collection"}
          <ArrowRight />
        </Button>
      </div>
      <Problem text={action.problem} />
      {list.copies.length > 0 && (
        <div className="grid gap-2">
          {list.copies.map((copy, i) => (
            <Link
              key={copy.id}
              className="text-info hover:underline"
              href={discoverPath(copy.id, true)}
            >
              Open checklist {list.copies.length - i} · {copy.progress} ·{" "}
              {clock && formatAsOf(copy.at, clock.timezone, clock.now)}
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}
export function CollectionPage({ id, children }: { id: string; children: ReactNode }): ReactNode {
  const load = useCurrent(
    useCallback(async (signal: AbortSignal) => collectionApi.get(id, signal), [id]),
  );
  const file = useAction({ again: true });
  if (load.state === "failed") {
    return <Problem text={load.message} />;
  }
  if (load.state === "loading") {
    return <p role="status">Opening checklist…</p>;
  }
  const list = load.value;
  return (
    <>
      <ListLinks list={list} />
      {list.started && <DecisionLinks id={list.id} />}
      <div className="grid min-w-0 gap-4 rounded-card bg-card p-5 shadow-card">
        <h2 className="font-semibold">Definition of done</h2>
        <Completion list={list} />{" "}
        <ul>
          {list.steps.map((step) => (
            <Result key={step.item} list={list} step={step} />
          ))}
        </ul>
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-3">
          {children}
          {list.started && (
            <ConfirmRemove
              name="checklist and its exclusive notes"
              variant="ghost"
              onConfirm={async () => {
                await collectionApi.remove(list);
                reportWrote();
                navigate(discoverPath(undefined, true));
              }}
            />
          )}
          <Button
            size="sm"
            variant="ghost"
            disabled={file.busy}
            onClick={() => {
              file.run(async () => collectionApi.download(id));
            }}
          >
            <Download />
            definition-of-done.md
          </Button>
          <Problem text={file.problem} />
        </div>
      </div>
    </>
  );
}

function Completion({ list }: { list: Checklist }) {
  return (
    <>
      {list.started ? (
        <div className="grid gap-2" role="status">
          <p className="font-medium">
            {list.complete && "Complete · "}
            {list.verified} of {list.total} verified
          </p>
          <progress
            className="h-1 w-full accent-current"
            value={list.verified}
            max={list.total}
            aria-label="Verified results"
          />
          <p className="text-xs text-fg-2">
            Only you can see this checklist. Check each result after you’ve seen it work.
          </p>
        </div>
      ) : (
        <p className="text-fg-2">
          Starting saves a private checklist in Library. Nothing runs until you set it up.
        </p>
      )}
    </>
  );
}

function DecisionLinks({ id }: { id: string }) {
  const data = useCurrent(
    useCallback(async (signal: AbortSignal) => noteApi.references(id, signal), [id]),
  );
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Button asChild size="sm" variant="ghost">
        <Link href={objectPath(id)}>
          Context{data.state === "loaded" && ` · ${String(data.value.owned.length)}`}
        </Link>
      </Button>
      <Button asChild size="sm" variant="ghost">
        <Link href={objectPath(id, "References")}>References</Link>
      </Button>
      <Button asChild size="sm" variant="secondary">
        <Link href={`${contextPath("new", id)}&type=Decision`}>Add decision</Link>
      </Button>
    </div>
  );
}
