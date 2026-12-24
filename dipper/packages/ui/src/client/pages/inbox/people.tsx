import type { ReactNode } from "react";
import { listed, type InboxItem, type InboxPeople } from "@dipper/core/browser";
import { useState } from "react";
import { Button } from "../../../vendor/shadcn/button.tsx";
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "../../../vendor/shadcn/dialog.tsx";
import { Input } from "../../../vendor/shadcn/input.tsx";
import { hasCode } from "../../data/load.ts";
import { useAction } from "../../data/action.ts";
import { Problem } from "../../states/problem.tsx";
import type { Reader } from "./model.ts";

interface ChooseProps {
  readonly directory: InboxPeople;
  readonly omit: readonly string[];
  readonly selected: string[];
  readonly onChange: (people: string[]) => void;
  readonly label: string;
}

export function People({ directory, omit, selected, onChange, label }: ChooseProps): ReactNode {
  const [filter, setFilter] = useState("");
  const names = directory.people.filter(({ email }) => !omit.includes(email));
  const matches = names.filter(({ email, handle }) =>
    `${email} ${handle}`.includes(filter.trim().toLowerCase()),
  );
  return (
    <fieldset className="flex min-w-0 flex-col gap-2">
      <legend className="mb-1.5 text-[13px] font-medium">{label}</legend>
      {names.length > 6 ? (
        <Input
          aria-label="Search coworkers"
          value={filter}
          placeholder="Search coworkers"
          onChange={(event) => {
            setFilter(event.target.value);
          }}
        />
      ) : null}
      <div className="flex max-h-40 flex-wrap gap-2 overflow-y-auto p-1">
        {matches.map(({ email, handle }) => (
          <label
            key={email}
            className="flex min-w-0 cursor-pointer items-center gap-2 rounded-control border px-2.5 py-1.5 text-[13px] has-checked:border-brand has-checked:bg-brand-tint has-checked:text-brand-strong"
          >
            <input
              type="checkbox"
              className="accent-brand"
              checked={selected.includes(email)}
              onChange={(event) => {
                onChange(
                  event.target.checked ? [...selected, email] : selected.filter((p) => p !== email),
                );
              }}
            />
            <span className="truncate" title={email}>
              {handle}
              <span className="sr-only"> {email}</span>
            </span>
          </label>
        ))}
        {!matches.length ? <p className="text-sm text-fg-2">No other coworkers found.</p> : null}
      </div>
    </fieldset>
  );
}

interface AddProps {
  readonly reader: Reader;
  readonly item: InboxItem;
  readonly named?: string[];
  readonly onAdded: (item: InboxItem, added?: string[]) => void;
  readonly onCancel: () => void;
}

function useAdd({ reader, item, named, onAdded }: AddProps) {
  const [chosen, setChosen] = useState<string[]>(named ?? []);
  const [version] = useState(item.version);
  const action = useAction({ again: true });
  const [conflict, setConflict] = useState(false);
  const stale = conflict || version !== item.version;
  const add = async () => {
    if (stale) {
      onAdded(await reader.api.inboxGet(item.id));
      return;
    }
    try {
      const updated = await reader.api.inboxAdd({
        id: item.id,
        version,
        people: chosen,
        confirmHistory: true,
      });
      onAdded(updated, chosen);
    } catch (error) {
      if (!hasCode(error, "conflict")) {
        throw error;
      }
      setConflict(true);
    }
  };
  return { chosen, setChosen, stale, action, add };
}

export function AddPeople(props: AddProps): ReactNode {
  const { reader, item, named, onCancel } = props;
  const { chosen, setChosen, stale, action, add } = useAdd(props);
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !action.busy) {
          onCancel();
        }
      }}
    >
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto">
        <DialogTitle>{stale ? "The thread changed" : "Add to this thread?"}</DialogTitle>
        <DialogDescription>
          {stale ? (
            "No one was added. Review the latest messages before sharing this thread."
          ) : (
            <>
              {chosen.length ? listed(chosen) : "Anyone you add"} will see everything already said,
              including files and requests.
              {named ? " You can review your reply before sending it." : null}
            </>
          )}
        </DialogDescription>
        {!named && !stale ? (
          <People
            label="Add coworkers"
            directory={reader.directory}
            omit={item.participants}
            selected={chosen}
            onChange={setChosen}
          />
        ) : null}
        <Problem text={action.problem} />
        <DialogFooter>
          <Button variant="ghost" disabled={action.busy} onClick={onCancel}>
            Cancel
          </Button>
          <Button
            disabled={action.busy || (!stale && !chosen.length)}
            onClick={() => {
              action.run(add);
            }}
          >
            {stale ? "Review thread" : "Add to thread"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
