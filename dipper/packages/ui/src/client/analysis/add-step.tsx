// The line between two steps that adds one there (concept/notebooks.md#editing-by-hand): text, or a
// step that already runs, for its author to change.
import { NAME } from "@dipper/core/browser";
import { PlusIcon } from "lucide-react";
import { useState, type ReactNode } from "react";
import { Button } from "../../vendor/shadcn/button.tsx";
import { Input } from "../../vendor/shadcn/input.tsx";
import { Popover, PopoverContent, PopoverTrigger } from "../../vendor/shadcn/popover.tsx";
import type { SendOp } from "../data/app-edit.ts";
import { usePage } from "../page.ts";
import { addStep, addText, readsAt, showNext, STARTERS, type Spot } from "./step-edits.ts";
import { kindOf } from "./steps.ts";
import type { AnalysisEdit } from "./use-runs.ts";
import { useWording } from "../wording/level.tsx";
import { ANALYSIS } from "../wording/analysis.ts";

function freeName(taken: ReadonlySet<string>): string {
  let count = taken.size + 1;
  while (taken.has(`step_${String(count)}`)) {
    count += 1;
  }
  return `step_${String(count)}`;
}

function problemWith(name: string, taken: ReadonlySet<string>): string | undefined {
  if (taken.has(name)) {
    return "Another step has this name.";
  }
  return NAME.test(name) ? undefined : "Use lowercase letters, digits and underscores.";
}

interface AddProps {
  readonly spot: Spot;
  readonly edit: AnalysisEdit;
  /** Sends the op that adds text, which then opens to be written. */
  readonly send: SendOp;
}

type ChoiceProps = AddProps & { readonly close: () => void };

function AddText({ spot, edit, send, close }: ChoiceProps): ReactNode {
  return (
    <Button
      variant="ghost"
      size="sm"
      className="justify-start"
      onClick={() => {
        const shown = showNext(spot);
        close();
        if (shown !== undefined) {
          void edit(shown);
        }
        // It waits for the edit before it, and takes the row above what that added.
        void send(addText(spot));
      }}
    >
      Text
    </Button>
  );
}

function Choices({ spot, edit, send, close }: ChoiceProps): ReactNode {
  const say = useWording(ANALYSIS);
  const { datasets = {} } = usePage().app;
  const taken = new Set(Object.keys(datasets));
  const [name, setName] = useState(() => freeName(taken));
  const problem = problemWith(name, taken);
  const above = readsAt(spot, datasets);
  return (
    <>
      <label className="flex flex-col gap-1 text-caption text-fg-2">
        Name, which later steps read it by
        <Input
          value={name}
          aria-invalid={problem !== undefined}
          className="font-mono"
          onChange={(event) => {
            setName(event.target.value);
          }}
        />
      </label>
      {problem === undefined ? null : <p className="text-caption text-destructive">{problem}</p>}
      <div className="grid gap-1">
        {STARTERS.map((kind) => (
          <Button
            key={kind}
            variant="ghost"
            size="sm"
            className="justify-start"
            disabled={problem !== undefined || (kind !== "warehouse" && above === undefined)}
            onClick={() => {
              close();
              void edit(addStep(name, kind, spot, datasets));
            }}
          >
            {kindOf({ source: kind }, say)}
          </Button>
        ))}
        <AddText {...{ spot, edit, send, close }} />
      </div>
    </>
  );
}

export function AddStep({ spot, edit, send }: AddProps): ReactNode {
  const [open, setOpen] = useState(false);
  const last = spot.index === spot.steps.length;
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label={last ? "Add a step at the end" : `Add a step at ${String(spot.index + 1)}`}
          className={`-my-3 flex h-6 items-center text-fg-2 transition-opacity hover:opacity-100 focus-visible:opacity-100 aria-expanded:opacity-100 ${last ? "my-0" : "[@media(hover:hover)]:opacity-0"}`}
        >
          <span className="h-px flex-1 bg-line-strong" />
          <span className="flex h-6 items-center gap-1 rounded-full bg-card px-1.5 text-caption font-medium shadow-card">
            <PlusIcon className="size-3.5" />
            {last ? <span className="pr-1">Add a step</span> : null}
          </span>
          <span className="h-px flex-1 bg-line-strong" />
        </button>
      </PopoverTrigger>
      <PopoverContent aria-label="Add a step" className="flex w-72 flex-col gap-2 p-3">
        <Choices
          spot={spot}
          edit={edit}
          send={send}
          close={() => {
            setOpen(false);
          }}
        />
      </PopoverContent>
    </Popover>
  );
}
