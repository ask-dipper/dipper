import {
  NoteDetail,
  Suggestions,
  SuggestionKey,
  type NoteApproval,
  type Suggestion,
  type NoteInput,
} from "@dipper/core/browser";
import { ChevronRight } from "lucide-react";
import { createContext, useContext, useState, type ReactNode } from "react";
import { Button } from "../../vendor/shadcn/button.tsx";
import { run } from "../api.ts";
import { untagged } from "../chat/answer-tags.ts";
import { AnswerMarkdown } from "../chat/messages.tsx";
import { reportWrote } from "../data/change-signal.ts";
import { useAction } from "../data/action.ts";
import { useCurrent } from "../data/current.ts";
import { counted } from "../data/format.ts";
import { Problem } from "../states/problem.tsx";
import { NoteEditor } from "./editor.tsx";
import { NoteIcon } from "./controls.tsx";

export const proposalApi = {
  list: async (signal: AbortSignal): Promise<Suggestion[]> =>
    run("suggestion.list", {}, Suggestions, signal),
  dismiss: async (id: string): Promise<void> => {
    await run("suggestion.dismiss", { id }, SuggestionKey);
    reportWrote();
  },
  approve: async (input: NoteApproval): Promise<void> => {
    await run("suggestion.approve", input, NoteDetail);
    reportWrote();
  },
};

function visibility(audience: string): string {
  if (audience === "Workspace") {
    return "Everyone in the workspace can see this note once saved.";
  }
  return audience === "Only you" ? "Only you can see this note." : `Visible to: ${audience}`;
}

function CurrentNote({ note }: { note: NoteInput }) {
  return (
    <details className="group/review min-w-0">
      <summary className="flex min-h-6 cursor-pointer list-none items-center gap-1 rounded-sm text-[12.5px] text-fg-2 hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring focus-visible:outline-none">
        <ChevronRight aria-hidden className="size-4 shrink-0 group-open/review:rotate-90" />
        View current note
      </summary>
      <div className="mt-2 grid min-w-0 gap-2">
        <h4 className="font-semibold">{untagged(note.title)}</h4>
        <AnswerMarkdown text={note.body} />
        <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-2 text-[12.5px] leading-5 [&_dt]:text-fg-2">
          <dt>Type</dt>
          <dd>{note.type}</dd>
          <dt>Use in chat</dt>
          <dd>{note.inclusion === "Reference" ? "When relevant" : note.inclusion}</dd>
          <dt>Review</dt>
          <dd>
            {counted(note.days, "day")} after verification
            {note.onChange ? " or sooner if the item changes" : ""}
          </dd>
        </dl>
      </div>
    </details>
  );
}

function SuggestionHeading({ item, editing }: { item: Suggestion; editing: boolean }) {
  return (
    <header className="grid gap-1">
      <h3 className="flex items-start gap-2 font-semibold [&_svg]:mt-0.5">
        <NoteIcon type={item.proposed.type} />
        {editing ? "Edit suggestion" : untagged(item.proposed.title)}
      </h3>
      <p className="text-[12.5px] text-fg-2">{visibility(item.audience)}</p>
    </header>
  );
}

export function ReviewSuggestion({ item }: { item: Suggestion }): ReactNode {
  const [editing, edit] = useState(false);
  const [message, set] = useState("");
  const { id, proposed, audience, conflict } = item;
  const showEditor = editing && !conflict;
  async function approve(wording: NoteInput) {
    await proposalApi.approve({ id, wording, audience });
    set("Note saved · Unverified");
  }
  const dismiss = async () => {
    await proposalApi.dismiss(id);
    set("Dismissed");
  };
  if (message !== "") {
    return (
      <p role="status" className="text-xs text-fg-2">
        {message}
      </p>
    );
  }
  return (
    <section
      aria-label="Suggested note"
      className="grid w-full max-w-3xl min-w-0 grid-cols-1 gap-3 rounded-control bg-sunken p-4 text-sm wrap-anywhere"
    >
      <SuggestionHeading item={item} editing={showEditor} />
      {conflict && (
        <p role="alert" className="text-warning">
          This note has changed. Dismiss this suggestion and ask Dipper for a new one.
        </p>
      )}
      {!showEditor && <AnswerMarkdown text={proposed.body} />}
      {item.current && <CurrentNote note={item.current} />}
      {showEditor ? (
        <NoteEditor
          initial={proposed}
          review
          canShare={false}
          onSave={approve}
          cancel={() => {
            edit(false);
          }}
        />
      ) : (
        <Decision
          item={item}
          edit={() => {
            edit(true);
          }}
          approve={async () => approve(proposed)}
          dismiss={dismiss}
        />
      )}
    </section>
  );
}

export function PendingReviews({ home }: { home: string | undefined }): ReactNode {
  const state = useCurrent(proposalApi.list);
  if (state.state === "failed") {
    return <Problem text={state.message} />;
  }
  if (state.state !== "loaded") {
    return null;
  }
  const items = state.value.filter((s) => home === undefined || s.proposed.home === home);
  if (items.length === 0) {
    return null;
  }
  return (
    <details className="rounded-control text-sm">
      <summary className="cursor-pointer text-info">Suggested changes · {items.length}</summary>
      <div className="mt-3 grid gap-3">
        {items.map((item) => (
          <ReviewSuggestion key={item.id + item.audience} item={item} />
        ))}
      </div>
    </details>
  );
}

const Reviews = createContext<Suggestion[] | undefined>(undefined);
export function ReviewProvider({
  active,
  children,
}: {
  active: boolean;
  children: ReactNode;
}): ReactNode {
  const state = useCurrent(active ? proposalApi.list : undefined);
  return (
    <Reviews.Provider value={state.state === "loaded" ? state.value : undefined}>
      {children}
    </Reviews.Provider>
  );
}
/** History only stores the handle. Reopening a chat cannot bring a dismissed proposal back. */
export function InlineSuggestion({ id }: { id: string }): ReactNode {
  const items = useContext(Reviews);
  if (!items) {
    return null;
  }
  const item = items.find((p) => p.id === id);
  return item ? (
    <ReviewSuggestion key={item.id + item.audience} item={item} />
  ) : (
    <p className="text-xs text-fg-2">Suggestion closed or unavailable</p>
  );
}

function Decision({
  item,
  edit,
  approve,
  dismiss,
}: {
  item: Suggestion;
  edit: () => void;
  approve: () => Promise<void>;
  dismiss: () => Promise<void>;
}) {
  const action = useAction();
  return (
    <>
      <div className="flex flex-wrap items-center gap-1">
        {!item.conflict && (
          <>
            <Button
              size="sm"
              disabled={action.busy}
              onClick={() => {
                action.run(approve);
              }}
            >
              {item.current ? "Save changes" : "Save note"}
            </Button>
            <Button size="sm" variant="ghost" disabled={action.busy} onClick={edit}>
              Edit
            </Button>
          </>
        )}
        <Button
          variant="ghost"
          size="sm"
          disabled={action.busy}
          onClick={() => {
            action.run(dismiss);
          }}
        >
          Dismiss
        </Button>
      </div>
      <Problem text={action.problem} />
    </>
  );
}
