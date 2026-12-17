import { Sources, type Source } from "@dipper/core/browser";
import { BookOpen, ChevronRight, FileText } from "lucide-react";
import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from "react";
import { Button } from "../../vendor/shadcn/button.tsx";
import { api, run } from "../api.ts";
import { useClock } from "../data/clock.ts";
import { dayOf } from "../data/when.ts";
import { Link } from "../navigation/router.tsx";
import { usePageChat } from "../page-chat.ts";
import { contextPath, objectPath } from "../context/notes-api.ts";
import { useCurrent } from "../data/current.ts";
import { NoteIcon } from "../context/controls.tsx";

const Evidence = createContext<ReadonlyMap<string, Source>>(new Map());
export const sourceApi = {
  read: async (keys: string[], signal: AbortSignal): Promise<Source[]> =>
    run("note.citations", { keys }, Sources, signal),
};
async function sourcesFor(token: string, signal: AbortSignal): Promise<Source[]> {
  const keys = token.split(",");
  const out: Source[] = [];
  for (let start = 0; start < keys.length; start += 80) {
    const visible = await sourceApi.read(keys.slice(start, start + 80), signal);
    out.push(...visible);
  }
  return out;
}
/** One live permission check for the transcript. Saved answers contain only opaque keys. */
export function SourceProvider({
  keys,
  children,
}: {
  keys: string[];
  children: ReactNode;
}): ReactNode {
  const token = [...new Set(keys)].join(",");
  const read = useCallback(async (signal: AbortSignal) => sourcesFor(token, signal), [token]);
  const state = useCurrent(token === "" ? undefined : read);
  const rows = state.state === "loaded" ? state.value : undefined;
  const sources = useMemo(() => new Map(rows?.map((s) => [s.key, s])), [rows]);
  return <Evidence.Provider value={sources}>{children}</Evidence.Provider>;
}

interface Question {
  question?: string | undefined;
}
function detailsUrl(source: Source): string {
  return source.kind === "Note" ? contextPath(source.id) : objectPath(source.id, "Overview");
}
function Actions({ source, question }: { source: Source } & Question) {
  const chat = usePageChat();
  const isNote = source.kind === "Note";
  const href = detailsUrl(source);
  return (
    <div className="mt-1 flex flex-wrap items-center gap-3 text-xs">
      <Link className="text-info hover:underline" href={href}>
        Open source
      </Link>
      {isNote && source.canEdit && (
        <Link href={`${href}&edit=true`} className="text-info hover:underline">
          Correct note
        </Link>
      )}
      {isNote && chat && question !== undefined && (
        <Button
          size="sm"
          variant="secondary"
          data-dipper-launch=""
          onClick={() => {
            chat.ask({ text: question, withoutNote: source.id });
          }}
        >
          Retry without this note
        </Button>
      )}
    </div>
  );
}
function SourceDetail({ source, question }: { source: Source } & Question) {
  const clock = useClock(api);
  const day = (at: string) => clock && dayOf(at, clock.now, clock.timezone);
  return (
    <div className="grid min-w-0 gap-1.5 pb-3 pl-6 text-xs text-fg-2 wrap-anywhere">
      <p>
        {source.home ?? source.kind} · {source.audience} · {source.status}
      </p>
      {source.body !== undefined && (
        <p className="whitespace-pre-wrap text-foreground">{source.body}</p>
      )}
      {source.by !== undefined && (
        <p>
          {source.by} {source.at !== undefined && <> · {day(source.at)}</>}
        </p>
      )}
      {source.evidence !== undefined && <p>Evidence · {source.evidence}</p>}
      {source.expiresAt !== undefined && <p>Expires {day(source.expiresAt)}</p>}
      <Actions source={source} question={question} />
    </div>
  );
}
function EvidenceRow({ source, question }: { source: Source } & Question) {
  const [expanded, show] = useState(false);
  const Icon = source.kind === "Note" ? FileText : BookOpen;
  return (
    <li className="min-w-0 border-t border-line-faint first:border-none">
      <button
        type="button"
        className="flex w-full items-center gap-2 rounded-control py-2.5 text-left hover:text-info"
        aria-expanded={expanded}
        onClick={() => {
          show(!expanded);
        }}
      >
        {source.type ? (
          <NoteIcon type={source.type} />
        ) : (
          <Icon aria-hidden className="size-4 shrink-0" />
        )}
        <span className="min-w-0 flex-1 wrap-anywhere">{source.title}</span>
        <span className="text-xs text-fg-2">{source.type ?? source.kind}</span>
        <ChevronRight className={expanded ? "size-3 rotate-90" : "size-3"} />
      </button>
      {expanded && <SourceDetail source={source} question={question} />}
    </li>
  );
}
function needsReview(row: Source): boolean {
  return row.status === "Disputed" || row.status === "Stale" || row.status === "Changed";
}

export function AnswerSources({ keys, question }: { keys: string[] } & Question): ReactNode {
  const [expanded, show] = useState(false);
  const sources = useContext(Evidence);
  const selected = keys.flatMap((key) => sources.get(key) ?? []);
  const used = selected.filter((s) => !needsReview(s));
  const review = selected.filter(needsReview);
  if (!selected.length) {
    return null;
  }
  return (
    <div className="mt-2 grid min-w-0 gap-2 text-[13px]">
      {review.map((s) => (
        <p key={s.key} className="text-xs text-fg-2 wrap-anywhere">
          <Link className="underline" href={detailsUrl(s)}>
            {s.title} needs checking
          </Link>{" "}
          · {s.status}. Excluded from current evidence.
        </p>
      ))}
      {used.length > 0 && (
        <button
          type="button"
          aria-expanded={expanded}
          className="flex items-center gap-1 justify-self-start rounded-control py-1 text-xs text-fg-3 hover:text-foreground"
          onClick={() => {
            show(!expanded);
          }}
        >
          <ChevronRight className={expanded ? "size-3 rotate-90" : "size-3"} />
          Context · {used.length} {used.length === 1 ? "source" : "sources"}
        </button>
      )}
      {expanded && used.length > 0 && (
        <ul className="min-w-0 rounded-control bg-sunken px-3">
          {used.map((source) => (
            <EvidenceRow key={source.key} source={source} question={question} />
          ))}
        </ul>
      )}
    </div>
  );
}
