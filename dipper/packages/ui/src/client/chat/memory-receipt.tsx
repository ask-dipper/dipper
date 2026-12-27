// Inline expandable memory receipt shown under a chat reply (#1154).
// Always reads the live receipt on expand so expanding an old receipt after Forget can never
// recover erased content.
import { useState, type ReactNode } from "react";

export interface LiveMemoryReceipt {
  readonly action: "added" | "updated";
  readonly category: string;
  readonly value: string;
  readonly previousValue: string | null;
  readonly revision: number;
}

export interface MemoryReceiptProps {
  readonly action: "added" | "updated";
  readonly category: string;
  readonly revision: number;
  readonly loadReceipt: (category: string, revision: number) => Promise<LiveMemoryReceipt | null>;
  readonly onEdit: (category: string, value: string) => Promise<LiveMemoryReceipt>;
  readonly onUndo: (category: string) => Promise<{ readonly action?: "removed" | "restored" }>;
}

type ReceiptStatus = "idle" | "loading" | "loaded" | "forgotten" | "undone";

interface ExpandedBodyProps {
  readonly receipt: LiveMemoryReceipt;
  readonly editing: boolean;
  readonly draft: string;
  readonly busy: boolean;
  readonly onDraftChange: (value: string) => void;
  readonly onStartEdit: () => void;
  readonly onSaveEdit: () => void;
  readonly onCancelEdit: () => void;
  readonly onUndo: () => void;
}

function ExpandedBody({
  receipt,
  editing,
  draft,
  busy,
  onDraftChange,
  onStartEdit,
  onSaveEdit,
  onCancelEdit,
  onUndo,
}: ExpandedBodyProps): ReactNode {
  if (editing) {
    return (
      <div className="mt-1.5 flex items-center gap-2">
        <input
          aria-label="Preference value"
          className="rounded-control border px-2 py-0.5 text-caption"
          value={draft}
          onChange={(event) => {
            onDraftChange(event.target.value);
          }}
        />
        <button type="button" disabled={busy || draft.trim() === ""} onClick={onSaveEdit}>
          Save
        </button>
        <button type="button" disabled={busy} onClick={onCancelEdit}>
          Cancel
        </button>
      </div>
    );
  }
  return (
    <div className="mt-1.5 space-y-1">
      <p className="text-caption">
        {receipt.action === "updated" && receipt.previousValue !== null
          ? `${receipt.category}: ${receipt.previousValue} → ${receipt.value}`
          : `${receipt.category}: ${receipt.value}`}
      </p>
      <div className="flex items-center gap-3 text-caption">
        <button type="button" disabled={busy} onClick={onStartEdit}>
          Edit
        </button>
        <button type="button" disabled={busy} onClick={onUndo}>
          Undo
        </button>
      </div>
    </div>
  );
}

interface ReceiptState {
  readonly open: boolean;
  readonly status: ReceiptStatus;
  readonly receipt: LiveMemoryReceipt | null;
  readonly editing: boolean;
  readonly draft: string;
  readonly busy: boolean;
}

const INITIAL: ReceiptState = {
  open: false,
  status: "idle",
  receipt: null,
  editing: false,
  draft: "",
  busy: false,
};

function useMemoryReceipt({
  category,
  revision,
  loadReceipt,
  onEdit,
  onUndo,
}: Omit<MemoryReceiptProps, "action">) {
  const [state, setState] = useState<ReceiptState>(INITIAL);
  const patch = (next: Partial<ReceiptState>) => {
    setState((prev) => ({ ...prev, ...next }));
  };

  const toggle = async () => {
    if (state.open) {
      patch({ open: false });
      return;
    }
    patch({ open: true, status: "loading" });
    const live = await loadReceipt(category, revision);
    patch({
      receipt: live,
      draft: live?.value ?? "",
      status: live === null ? "forgotten" : "loaded",
    });
  };

  const saveEdit = async () => {
    const trimmed = state.draft.trim();
    if (state.receipt === null || trimmed === "") {
      return;
    }
    patch({ busy: true });
    try {
      const updated = await onEdit(state.receipt.category, trimmed);
      patch({ receipt: updated, draft: updated.value, editing: false });
    } finally {
      patch({ busy: false });
    }
  };

  const undo = async () => {
    if (state.receipt === null) {
      return;
    }
    patch({ busy: true });
    try {
      await onUndo(state.receipt.category);
      patch({ receipt: null, status: "undone" });
    } finally {
      patch({ busy: false });
    }
  };

  return { state, patch, toggle, saveEdit, undo };
}

function StatusMessage({ status }: { readonly status: ReceiptStatus }): ReactNode {
  if (status === "loading") {
    return <p className="mt-1">Loading…</p>;
  }
  if (status === "forgotten") {
    return <p className="mt-1">This memory was forgotten.</p>;
  }
  if (status === "undone") {
    return <p className="mt-1">Change undone.</p>;
  }
  return null;
}

/** Small expandable "Added to memory ▾" / "Updated memory ▾" receipt under a chat reply. */
export function MemoryReceipt({ action, ...rest }: MemoryReceiptProps): ReactNode {
  const { state, patch, toggle, saveEdit, undo } = useMemoryReceipt(rest);
  const label = action === "added" ? "Added to memory" : "Updated memory";
  return (
    <div className="mt-1 text-caption text-muted-foreground">
      <button
        type="button"
        aria-expanded={state.open}
        onClick={() => {
          void toggle();
        }}
      >
        {label} ▾
      </button>
      {state.open ? <StatusMessage status={state.status} /> : null}
      {state.open && state.status === "loaded" && state.receipt !== null ? (
        <ExpandedBody
          receipt={state.receipt}
          editing={state.editing}
          draft={state.draft}
          busy={state.busy}
          onDraftChange={(draft) => {
            patch({ draft });
          }}
          onStartEdit={() => {
            patch({ editing: true });
          }}
          onSaveEdit={() => {
            void saveEdit();
          }}
          onCancelEdit={() => {
            patch({ draft: state.receipt?.value ?? "", editing: false });
          }}
          onUndo={() => {
            void undo();
          }}
        />
      ) : null}
    </div>
  );
}
