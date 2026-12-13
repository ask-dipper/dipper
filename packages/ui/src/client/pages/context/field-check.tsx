import {
  fieldClaim,
  fieldOf,
  FieldRefs,
  NoteDetail,
  type NoteInput,
  type NoteView,
} from "@dipper/core/browser";
import { useState, useCallback, type ReactNode } from "react";
import { Button } from "../../../vendor/shadcn/button.tsx";
import { run } from "../../api.ts";
import { useAction } from "../../data/action.ts";
import { reportWrote } from "../../data/change-signal.ts";
import { Problem } from "../../states/problem.tsx";
import { noteApi } from "./notes-api.ts";
import { useCurrent } from "./live.ts";
import { select } from "./controls.tsx";

function FieldPreview({ claim }: { claim: NoteInput }) {
  return (
    <>
      <p className="wrap-anywhere">
        {claim.title} · {claim.body}
      </p>
      <p className="text-xs text-fg-2">
        Workspace · Reference · Unverified · Review after 30 days or on change
      </p>
    </>
  );
}
function useFields(home: string) {
  return useCurrent(
    useCallback(
      async (signal: AbortSignal) => run("note.fields", { home }, FieldRefs, signal),
      [home],
    ),
  );
}
export function AddField({ home, done }: { home: string; done: (id: string) => void }): ReactNode {
  const read = useFields(home);
  const [choice, set] = useState("");
  const action = useAction({ again: true });
  if (read.state === "failed") {
    return <Problem text={read.message} />;
  }
  if (read.state !== "loaded" || read.value.length === 0) {
    return null;
  }
  const options = read.value.map((f) => fieldClaim(home, f));
  const claim = options.find((n) => n.body === choice);
  return (
    <details className="min-w-0 text-sm">
      <summary className="cursor-pointer text-info">Add a field reference</summary>
      <div className="mt-3 grid min-w-0 justify-items-start gap-3">
        <p>
          Check the field declaration against the installed connector. This cannot tell you whether
          any rows arrived.
        </p>
        <select
          className={`${select} w-full max-w-full`}
          aria-label="Source field"
          value={choice}
          onChange={(e) => {
            set(e.target.value);
          }}
        >
          <option value="">Choose a field</option>
          {options.map((n) => (
            <option key={n.body} value={n.body}>
              {n.body}
            </option>
          ))}
        </select>
        {claim && (
          <>
            <FieldPreview claim={claim} />
            <Button
              size="sm"
              disabled={action.busy}
              onClick={() => {
                action.run(async () => {
                  const saved = await noteApi.save(claim);
                  set("");
                  done(saved.id);
                });
              }}
            >
              Save shared field reference
            </Button>
          </>
        )}
        <Problem text={action.problem} />
      </div>
    </details>
  );
}
export function CheckField({ note }: { note: NoteView }): ReactNode {
  const action = useAction({ again: true });
  if (!note.canEdit || !fieldOf(note) || note.status === "Disputed") {
    return null;
  }
  return (
    <div className="grid justify-items-start gap-2">
      <p className="text-xs text-fg-2">
        A successful check verifies this field declaration. A missing field or disabled source
        records a dispute.
      </p>
      <Button
        disabled={action.busy}
        size="sm"
        variant="secondary"
        onClick={() => {
          action.run(async () => {
            await run("note.check", { id: note.id, version: note.version }, NoteDetail);
            reportWrote();
          });
        }}
      >
        Check field now
      </Button>
      <Problem text={action.problem} />
    </div>
  );
}
