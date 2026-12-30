// The receipt under a reply that saved one of the person's preferences
// (concept/business-context.md#personal-preferences). It reads what is saved now each time it
// opens, so an old receipt never brings back something the person had Dipper forget.
import type { MemorySaved } from "@dipper/agent/browser";
import type { PreferenceReceipt } from "@dipper/core/browser";
import { ChevronRightIcon, UserRoundIcon } from "lucide-react";
import { useState, type ReactNode } from "react";
import { Button } from "../../vendor/shadcn/button.tsx";
import { Input } from "../../vendor/shadcn/input.tsx";
import { cn } from "../../vendor/shadcn/utils.ts";
import type { Api } from "../api.ts";
import { useAction } from "../data/action.ts";
import { Problem } from "../states/problem.tsx";

type MemoryApi = Pick<Api, "getMemory" | "memoryReceipt" | "editMemory" | "undoMemory">;

interface MemoryReceiptProps {
  readonly saved: MemorySaved;
  readonly api: MemoryApi;
}

/** What the open receipt shows: the saved preference, or a line that says what became of it. */
type Found = PreferenceReceipt | "gone" | "undone";

const GONE = {
  gone: "Dipper no longer remembers this.",
  undone: "Undone.",
} as const;

function Edit({
  value,
  busy,
  onSave,
  onCancel,
}: {
  readonly value: string;
  readonly busy: boolean;
  readonly onSave: (value: string) => void;
  readonly onCancel: () => void;
}): ReactNode {
  const [words, setWords] = useState(value);
  return (
    <form
      className="flex flex-wrap items-center gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        if (words.trim() !== "") {
          onSave(words.trim());
        }
      }}
    >
      <Input
        autoFocus
        aria-label="What Dipper remembers"
        className="h-8 min-w-48 flex-1 text-label"
        maxLength={500}
        value={words}
        onChange={(event) => {
          setWords(event.target.value);
        }}
      />
      <Button type="submit" size="sm" disabled={busy || words.trim() === ""}>
        Save
      </Button>
      <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={onCancel}>
        Cancel
      </Button>
    </form>
  );
}

/** Saves the new words with the labels it has now: the command drops any left out. */
async function changed(api: MemoryApi, category: string, words: string): Promise<Found> {
  const { preferences } = await api.getMemory();
  const kept = preferences.find((each) => each.category === category);
  return kept === undefined ? "gone" : api.editMemory(category, words, kept);
}

interface SavedProps {
  readonly receipt: PreferenceReceipt;
  readonly api: MemoryApi;
  readonly onFound: (found: Found) => void;
}

/** The preference, what it was before, and the two ways to put it right. */
function Saved({ receipt, api, onFound }: SavedProps): ReactNode {
  const { category, value, previousValue } = receipt;
  const [editing, setEditing] = useState(false);
  const { busy, problem, run } = useAction({ again: true });
  const undo = (): void => {
    run(async () => {
      await api.undoMemory(category);
      onFound("undone");
    });
  };
  const save = (words: string): void => {
    run(async () => {
      onFound(await changed(api, category, words));
      setEditing(false);
    });
  };
  const onCancel = (): void => {
    setEditing(false);
  };
  if (editing) {
    return (
      <>
        <Edit value={value} busy={busy} onCancel={onCancel} onSave={save} />
        <Problem text={problem} />
      </>
    );
  }
  return (
    <>
      <p className="text-label font-medium wrap-anywhere text-foreground">{receipt.title}</p>
      <p className="text-label wrap-anywhere text-foreground">{value}</p>
      {previousValue === null ? null : (
        <p className="text-caption wrap-anywhere text-fg-3">Before: {previousValue}</p>
      )}
      <div className="-ml-2 flex gap-1">
        <Button
          size="sm"
          variant="ghost"
          disabled={busy}
          onClick={() => {
            setEditing(true);
          }}
        >
          Edit
        </Button>
        <Button size="sm" variant="ghost" disabled={busy} onClick={undo}>
          Undo
        </Button>
      </div>
      <Problem text={problem} />
    </>
  );
}

/** A quiet line that says Dipper remembered something, and opens to show, change or undo it. */
export function MemoryReceipt({ saved, api }: MemoryReceiptProps): ReactNode {
  const { action, category } = saved;
  const [open, setOpen] = useState(false);
  const [found, setFound] = useState<Found>();
  const { busy, problem, run } = useAction({ again: true });
  const toggle = (): void => {
    setOpen(!open);
    if (!open && found !== "undone") {
      run(async () => {
        setFound((await api.memoryReceipt(category)) ?? "gone");
      });
    }
  };
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <button
        type="button"
        aria-expanded={open}
        onClick={toggle}
        className="flex items-center gap-1.5 self-start text-caption text-fg-3 hover:text-foreground"
      >
        <UserRoundIcon aria-hidden className="size-3.5" />
        {action === "added" ? "Remembered for you" : "Updated what it remembers for you"}
        <ChevronRightIcon
          aria-hidden
          className={cn("size-3.5 transition-transform", open && "rotate-90")}
        />
      </button>
      {open ? (
        <div className="flex min-w-0 flex-col gap-1 pl-5">
          {found === undefined && busy ? <p className="text-caption text-fg-3">Loading…</p> : null}
          {found === "gone" || found === "undone" ? (
            <p className="text-caption text-fg-2">{GONE[found]}</p>
          ) : null}
          {typeof found === "object" ? (
            <Saved key={found.revision} receipt={found} api={api} onFound={setFound} />
          ) : null}
          <Problem text={problem} />
        </div>
      ) : null}
    </div>
  );
}
