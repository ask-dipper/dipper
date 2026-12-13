import {
  HealthEntries,
  reviewReasons,
  noteTypes,
  needsReview,
  pathOf,
  type Acknowledge,
  type HealthEntry,
  type HealthFilter,
} from "@dipper/core/browser";
import Type from "typebox";
import { ArrowLeft, BookOpen } from "lucide-react";
import { useState, type ReactNode } from "react";
import { Button } from "../../../vendor/shadcn/button.tsx";
import { run } from "../../api.ts";
import { SearchBox } from "../../components/search-box.tsx";
import { useAction } from "../../data/action.ts";
import { reportWrote } from "../../data/change-signal.ts";
import { Link } from "../../navigation/router.tsx";
import { Problem } from "../../states/problem.tsx";
import { usePageTitle } from "../../states/title.ts";
import { CardError } from "../../states/tile-states.tsx";
import { OpenNote } from "./context.tsx";
import { Freshness, NoteIcon, select } from "./controls.tsx";
import { ReviewDigest } from "./digest.tsx";
import { useCurrent } from "./live.ts";
import { objectPath, noteApi, contextPath } from "./notes-api.ts";
import { ReviewSuggestion } from "./suggestions.tsx";

async function checkHealth(signal: AbortSignal): Promise<HealthEntry[]> {
  return run("note.health", {}, HealthEntries, signal);
}
function ReviewButton({ target }: { target: Acknowledge }) {
  const action = useAction({ again: true });
  return (
    <div>
      <Button
        size="xs"
        variant="secondary"
        disabled={action.busy}
        onClick={() => {
          action.run(async () => {
            await run("note.review", target, Type.Object({ reviewed: Type.Boolean() }));
            reportWrote();
          });
        }}
      >
        Mark reviewed
      </Button>
      <Problem text={action.problem} />
    </div>
  );
}
function ReviewedNote({ row }: { row: HealthEntry }) {
  const homes = useCurrent(noteApi.homes);
  const notes = useCurrent(noteApi.list);
  if (notes.state === "failed") {
    return <Problem text={notes.message} />;
  }
  if (homes.state === "failed") {
    return <Problem text={homes.message} />;
  }
  if (homes.state !== "loaded" || notes.state !== "loaded") {
    return null;
  }
  return (
    <OpenNote
      key={row.id}
      id={row.id}
      homes={homes.value}
      canShare={notes.value.canShare}
      done={reportWrote}
    />
  );
}
function Detail({ row }: { row: HealthEntry }) {
  if (row.suggestion) {
    return <ReviewSuggestion key={row.id + row.suggestion.audience} item={row.suggestion} />;
  }
  const from = row.from;
  return (
    <div className="grid min-w-0 gap-5 rounded-card bg-card p-5 text-sm shadow-card">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-control bg-warning-bg p-3">
        <p className="font-medium">{row.reason}</p>
        {from !== undefined && row.canEdit && <ReviewButton target={{ brokenId: row.id }} />}
        {row.note?.reviewReason !== undefined && row.canEdit && (
          <ReviewButton target={{ id: row.id, version: row.note.version }} />
        )}
      </div>
      {from !== undefined ? (
        <Link
          className="text-info hover:underline"
          href={from.startsWith("note:") ? contextPath(from) : objectPath(from, "References")}
        >
          Review references from {row.title}
        </Link>
      ) : (
        <ReviewedNote row={row} />
      )}
    </div>
  );
}
function ReviewFilters({
  filter,
  change,
}: {
  filter: HealthFilter;
  change: (next: HealthFilter) => void;
}) {
  return (
    <div className="flex flex-wrap items-center gap-3">
      <select
        value={filter.issue ?? ""}
        className={select}
        aria-label="Review reason"
        onChange={(e) => {
          const { issue, ...rest } = filter;
          const value = reviewReasons.find((x) => x === e.target.value);
          change(value === undefined ? rest : { ...rest, issue: value });
        }}
      >
        <option value="">Needs review</option>
        {reviewReasons.map((why) => (
          <option key={why}>{why}</option>
        ))}
      </select>
      <select
        value={filter.type ?? ""}
        className={select}
        aria-label="Note type"
        onChange={(e) => {
          const { type, ...rest } = filter;
          const value = noteTypes.find((x) => x === e.target.value);
          change(value === undefined ? rest : { ...rest, type: value });
        }}
      >
        <option value="">All types</option>
        {noteTypes.map((type) => (
          <option key={type}>{type}</option>
        ))}
      </select>
      <SearchBox
        words={filter.text ?? ""}
        onWords={(text) => {
          change({ ...filter, text });
        }}
        label="Search context"
        className="w-full md:ml-auto md:w-72"
      />
    </div>
  );
}
function List({ rows }: { rows: HealthEntry[] }) {
  const [filter, change] = useState<HealthFilter>({});
  const [id, pick] = useState<string>();
  const visible = rows.filter((row) => needsReview(row, filter));
  const active = visible.find((row) => row.id === id) ?? visible[0];
  return (
    <>
      <ReviewFilters filter={filter} change={change} />
      <div className="grid min-w-0 items-start gap-5 md:grid-cols-[minmax(250px,30%)_minmax(0,1fr)]">
        <section
          aria-label="Items needing review"
          className="max-h-64 min-w-0 overflow-y-auto rounded-card bg-card shadow-card md:max-h-[calc(100dvh-18rem)]"
        >
          <p className="border-b border-line-faint px-4 py-2 text-xs text-fg-2">
            {visible.length} {visible.length === 1 ? "item" : "items"}
          </p>
          {visible.map((row) => (
            <button
              key={row.id}
              aria-current={active?.id === row.id}
              type="button"
              className="grid w-full min-w-0 gap-2 border-b border-line-faint p-4 text-left text-sm last:border-0 hover:bg-hover focus-visible:outline-offset-[-3px] aria-current:bg-selected"
              onClick={() => {
                pick(row.id);
              }}
            >
              <span className="flex flex-wrap items-start justify-between gap-2">
                <strong className="wrap-anywhere">{row.title}</strong>
                {row.issues.map((why) =>
                  why === "Stale" || why === "Disputed" || why === "Unverified" ? (
                    <Freshness key={why} status={why} />
                  ) : (
                    <span
                      key={why}
                      className="rounded-full bg-info-bg px-2 py-0.5 text-xs text-info"
                    >
                      {why}
                    </span>
                  ),
                )}
              </span>
              <span className="flex items-center gap-1.5 text-xs text-fg-2 wrap-anywhere">
                {row.type && <NoteIcon type={row.type} />}
                {row.homeTitle}
                {row.type && ` · ${row.type}`}
              </span>
            </button>
          ))}
        </section>
        {active ? (
          <Detail key={active.id} row={active} />
        ) : (
          <p role="status" className="p-4 text-sm text-fg-2">
            {rows.length === 0 ? "Nothing needs review." : "No matching items."}
          </p>
        )}
      </div>
    </>
  );
}
export function ContextHealthPage(): ReactNode {
  usePageTitle("Context health");
  const read = useCurrent(checkHealth);
  return (
    <main className="mx-auto flex w-full min-w-0 max-w-[1500px] flex-col gap-5 px-4 pt-6 pb-16 sm:px-8">
      <nav aria-label="Context" className="flex flex-wrap justify-between gap-2">
        <Button variant="ghost" asChild>
          <Link href={pathOf({ page: "discover" })}>
            <ArrowLeft />
            Back to Discover
          </Link>
        </Button>
        <Button variant="ghost" asChild>
          <Link href={contextPath()}>
            <BookOpen />
            All context
          </Link>
        </Button>
      </nav>
      <div className="flex flex-wrap items-start justify-between gap-4">
        <h1 className="text-[28px] font-bold tracking-tight">Context health</h1>
        <ReviewDigest />
      </div>
      <p className="text-sm text-fg-2">
        Review evidence before relying on a note. Approving a suggestion doesn’t verify it.
      </p>
      {read.state === "loading" && <p role="status">Checking Context…</p>}
      {read.state === "failed" && (
        <CardError
          heading="Can’t read Context health"
          message={read.message}
          onRetry={read.retry}
        />
      )}
      {read.state === "loaded" && <List rows={read.value} />}
    </main>
  );
}
