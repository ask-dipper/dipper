import type { ContextOverview, NoteObject, NoteView } from "@dipper/core/browser";
import {
  ArrowUpRight,
  ChartNoAxesCombined,
  ChevronDown,
  ChevronRight,
  Database,
  LayoutDashboard,
  MessageCircle,
  Plus,
} from "lucide-react";
import { useCallback, useState, type ReactNode } from "react";
import { Button } from "../../../vendor/shadcn/button.tsx";
import { reportWrote } from "../../data/change-signal.ts";
import { Link } from "../../navigation/router.tsx";
import { CardError } from "../../states/tile-states.tsx";
import { MarkdownText } from "../../components/markdown.tsx";
import { Freshness, NoteIcon } from "./controls.tsx";
import { blankNote, NoteEditor } from "./editor.tsx";
import { OptionalWording } from "./wording.tsx";
import { useCurrent } from "./live.ts";
import { noteApi, contextPath, objectPath } from "./notes-api.ts";

interface Options {
  inspect?: (id: string) => void;
  ask?: (() => void) | undefined;
}
const sourceLink =
  "inline-flex items-center gap-1 text-[13px] font-medium text-brand hover:underline";
function NoteRow({ note }: { note: NoteView }) {
  const last = note.checks.at(-1);
  return (
    <details className="group/note rounded-card border border-line-faint">
      <summary className="flex cursor-pointer list-none items-center gap-2 px-3 py-2 hover:bg-hover">
        <NoteIcon type={note.type} />
        <span className="grid min-w-0 flex-1">
          <span className="text-[13px] font-medium">{note.title}</span>
          <span className="text-xs text-fg-2">
            {note.homeTitle} · {note.type}
          </span>
        </span>
        <Freshness status={note.status} />
        <ChevronDown className="size-3.5 shrink-0 text-fg-2 group-open/note:rotate-180" />
      </summary>
      <div className="grid min-w-0 gap-2 px-3 pb-3">
        {(note.status === "Stale" || note.status === "Disputed") && (
          <p className="text-[13px] font-medium text-warning">
            Check this assumption before relying on it.
          </p>
        )}
        <MarkdownText text={note.body} />
        {last && (
          <p className="text-xs text-fg-2">
            {last.kind} by {last.by} · {last.evidence}
          </p>
        )}
        <Link className={sourceLink} href={contextPath(note.id, note.home)}>
          Review note
          <ArrowUpRight className="size-3.5" />
        </Link>
      </div>
    </details>
  );
}

function ObjectIcon({ kind }: { kind: string }) {
  const Icon =
    kind === "App"
      ? LayoutDashboard
      : kind === "Metric" || kind === "Component"
        ? ChartNoAxesCombined
        : Database;
  return <Icon className="size-4 shrink-0 text-fg-2" />;
}

function Related({ heading, items, inspect }: { heading: string; items: NoteObject[] } & Options) {
  if (!items.length) {
    return null;
  }
  const style = "flex w-full items-center gap-2 rounded-control py-1.5 text-left hover:bg-hover";
  return (
    <section className="grid min-w-0 gap-1">
      <h3 className="font-semibold">{heading}</h3>
      {items.map((item) => {
        const content = (
          <>
            <ObjectIcon kind={item.kind} />
            <span className="min-w-0 flex-1">{item.title}</span>
            <span className="text-xs text-fg-2">{item.kind}</span>
            <ChevronRight className="size-3.5 text-fg-2" />
          </>
        );
        return inspect === undefined ? (
          <Link className={style} href={objectPath(item.id, "Overview")} key={item.id}>
            {content}
          </Link>
        ) : (
          <button
            key={item.id}
            type="button"
            className={style}
            onClick={() => {
              inspect(item.id);
            }}
          >
            {content}
          </button>
        );
      })}
    </section>
  );
}

function Actions({ object, ask }: { object: NoteObject } & Options) {
  const [add, set] = useState(false);
  const cancel = () => {
    set(false);
  };
  if (add && object.canEdit) {
    return (
      <NoteEditor
        initial={{ ...blankNote(), home: object.id }}
        canShare={false}
        homes={[object]}
        cancel={cancel}
        onSave={async (draft) => {
          await noteApi.save(draft);
          reportWrote();
          cancel();
        }}
      />
    );
  }
  return (
    <div className="flex flex-wrap items-center gap-2 empty:hidden">
      {ask !== undefined && (
        <Button size="sm" onClick={ask}>
          <MessageCircle /> Ask about this
        </Button>
      )}
      {object.canEdit && (
        <Button
          size="sm"
          variant="secondary"
          onClick={() => {
            set(true);
          }}
        >
          <Plus /> Add note
        </Button>
      )}
    </div>
  );
}

function Assumptions({ notes }: { notes: NoteView[] }) {
  return notes.length === 0 ? null : (
    <section className="grid min-w-0 gap-2">
      <h3 className="font-semibold">Notes and assumptions</h3>
      {notes.map((note) => (
        <NoteRow key={note.id} note={note} />
      ))}
    </section>
  );
}

function Facts({ view, ...options }: { view: ContextOverview } & Options) {
  const { object, definition, notes, dependencies, usedBy, changes } = view;
  const inPanel = options.inspect !== undefined;
  const direct = dependencies.filter((d) => d.via === object.id);
  return (
    <div className="grid min-w-0 gap-5 text-sm wrap-anywhere">
      <div className="grid gap-2 border-b border-line-faint pb-4">
        {inPanel && (
          <div>
            <p className="flex items-center gap-1.5 text-xs text-fg-2">
              <ObjectIcon kind={object.kind} />
              {object.kind} · {object.audience}
            </p>
            <h2 className="mt-1 text-lg font-semibold tracking-tight">{object.title}</h2>
          </div>
        )}
        <p className="leading-relaxed">{definition}</p>
        {object.path !== undefined && (
          <Link className={sourceLink} href={object.path}>
            View definition
            <ArrowUpRight className="size-3.5" />
          </Link>
        )}
        <OptionalWording key={`${view.evidenceKey}-${view.wordingModel ?? ""}`} view={view} />
        <Actions object={object} ask={options.ask} />
      </div>
      <Assumptions notes={notes} />
      <Related heading="Depends on" items={direct} {...options} />
      {!inPanel && (
        <Related
          heading="Further upstream"
          items={dependencies.filter((d) => d.via !== object.id)}
          {...options}
        />
      )}
      <Related heading="Used by" items={usedBy} {...options} />
      {changes.length > 0 && (
        <section className="grid gap-1.5 text-[13px] text-fg-2">
          <h3 className="text-sm font-semibold text-foreground">Recent changes</h3>
          {changes.map((text, i) => (
            <p key={i}>{text}</p>
          ))}
        </section>
      )}
      {inPanel && (
        <div className="border-t border-line-faint pt-4">
          <Link href={objectPath(object.id)} className={sourceLink}>
            Open in Context
            <ChevronRight className="size-4" />
          </Link>
        </div>
      )}
    </div>
  );
}

export function FactualOverview({ id, ...options }: { id: string } & Options): ReactNode {
  const read = useCurrent(
    useCallback(async (signal: AbortSignal) => noteApi.overview(id, signal), [id]),
  );
  if (read.state === "failed") {
    return <CardError heading="Can’t open context" message={read.message} onRetry={read.retry} />;
  }
  return read.state === "loading" ? (
    <p role="status">Reading context…</p>
  ) : (
    <Facts key={id} view={read.value} {...options} />
  );
}
