import {
  NoteDetail,
  Suggestions,
  SuggestionKey,
  type NoteApproval,
  type Suggestion,
  type NoteInput,
} from "@dipper/core/browser";
import { createContext, useContext, useState, type ReactNode } from "react";
import { Button } from "../../../vendor/shadcn/button.tsx";
import { run } from "../../api.ts";
import { reportWrote } from "../../data/change-signal.ts";
import { useAction } from "../../data/action.ts";
import { Problem } from "../../states/problem.tsx";
import { useCurrent } from "./live.ts";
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
function Wording({ name, value }: { name: string; value: NoteInput }) {
  return (
    <div className="grid gap-1">
      <p className="text-xs text-fg-2">
        {name} · {value.type} · {value.inclusion}
      </p>
      <strong>{value.title}</strong>
      <p className="whitespace-pre-wrap">{value.body}</p>
      <p className="text-xs text-fg-2">
        Review after {value.days} days once verified{value.onChange ? " or sooner on change" : ""}.
      </p>
    </div>
  );
}

function Provenance({ item }: { item: Suggestion }) {
  return (
    <div className="grid gap-1">
      <p>{item.reason}</p>
      <p className="text-xs text-fg-2">Source · {item.source}</p>
      <p className="text-xs text-fg-2">
        {item.homeTitle} · {item.audience} · Unverified after approval
      </p>
    </div>
  );
}
export function ReviewSuggestion({ item }: { item: Suggestion }): ReactNode {
  const [editing, edit] = useState(false);
  const [message, set] = useState("");
  const { id, proposed, audience, conflict } = item;
  async function approve(wording: NoteInput) {
    await proposalApi.approve({ id, wording, audience });
    set("Approved · Unverified");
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
      className="grid min-w-0 gap-3 rounded-control bg-sunken p-4 text-sm wrap-anywhere"
    >
      <h3 className="flex items-center gap-2 font-medium">
        <NoteIcon type={proposed.type} />
        {item.current ? "Revise this note?" : "Remember this?"}
      </h3>
      <Provenance item={item} />
      {item.current && <Wording name="Current" value={item.current} />}
      {conflict && (
        <p role="alert">The note changed. Dismiss this version and propose a fresh revision.</p>
      )}
      {editing && !conflict ? (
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
          proposed={proposed}
          conflict={conflict}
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
  proposed,
  conflict,
  edit,
  approve,
  dismiss,
}: {
  proposed: NoteInput;
  conflict: boolean;
  edit: () => void;
  approve: () => Promise<void>;
  dismiss: () => Promise<void>;
}) {
  const action = useAction();
  return (
    <>
      <Wording name="Proposed" value={proposed} />
      <div className="flex flex-wrap items-center gap-2">
        {!conflict && (
          <>
            <Button
              size="sm"
              disabled={action.busy}
              onClick={() => {
                action.run(async () => approve());
              }}
            >
              Approve
            </Button>
            <Button
              size="sm"
              variant="secondary"
              disabled={action.busy}
              onClick={() => {
                edit();
              }}
            >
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
