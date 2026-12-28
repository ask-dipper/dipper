// The bar over the People table while people are ticked: one change for all of them, such as
// putting them in a group. The selected changes commit together.
import type { AccessList } from "@dipper/core/browser";
import { ChevronDownIcon } from "lucide-react";
import { useState, type ReactNode } from "react";
import { Button } from "../../../vendor/shadcn/button.tsx";
import { Popover, PopoverContent, PopoverTrigger } from "../../../vendor/shadcn/popover.tsx";
import type { Holding } from "../../stack-api.ts";
import type { Draw } from "./access-changes.ts";
import { holds, people as patchPeople } from "./access-patches.ts";
import { ROLES } from "../../data/person.ts";
import { roleOf } from "./role-picker.tsx";

export interface BulkBarProps {
  readonly access: AccessList;
  /** The emails ticked. */
  readonly people: readonly string[];
  /** The viewing person, whose own role nobody changes. */
  readonly me: string | null;
  readonly draw: Draw;
  readonly onClear: () => void;
}

interface PickProps {
  /** What picking does: "Add to group". */
  readonly label: string;
  readonly names: readonly string[];
  readonly onPick: (name: string) => void;
}

/** A button that opens a list of names, and does its one thing when a name is picked. */
function Pick({ label, names, onPick }: PickProps): ReactNode {
  const [open, setOpen] = useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          className="flex h-8 items-center gap-1.5 rounded-control border bg-card px-2.5 text-label text-foreground hover:bg-hover"
        >
          {label}
          <ChevronDownIcon aria-hidden="true" className="size-3.5 text-fg-3" />
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-52 p-1.5">
        <ul aria-label={label} className="flex max-h-64 flex-col overflow-y-auto">
          {names.length === 0 ? (
            <li className="px-2 py-1.5 text-label text-fg-3">None yet</li>
          ) : null}
          {names.map((name) => (
            <li key={name}>
              <button
                type="button"
                className="flex w-full rounded-control px-2 py-1.5 text-left text-label hover:bg-hover"
                onClick={() => {
                  setOpen(false);
                  onPick(name);
                }}
              >
                {name}
              </button>
            </li>
          ))}
        </ul>
      </PopoverContent>
    </Popover>
  );
}

export function BulkBar({ access, people, me, draw, onClear }: BulkBarProps): ReactNode {
  const groups = access.groups.map(({ name }) => name);
  const scopes = access.scopes.map(({ name }) => name);
  const hold = (kind: Holding["kind"], on: boolean) => (name: string) => {
    const holding = { kind, name, people };
    draw(holds(holding, on), async (api) => api.setHolding(holding, on));
  };
  const setRole = (picked: string) => {
    const role = roleOf(picked);
    const others = people.filter((email) => email.toLowerCase() !== me?.toLowerCase());
    if (others.length > 0) {
      draw(patchPeople(others, { role }), async (api) => api.changePeopleRole(others, role));
    }
  };
  return (
    <div
      role="group"
      aria-label="Change the selected people"
      className="mx-5 mt-3 flex flex-wrap items-center gap-2 rounded-control bg-selected px-3 py-2 text-label"
    >
      <span className="mr-1 font-semibold text-foreground">{people.length} selected</span>
      <Pick label="Add to group" names={groups} onPick={hold("group", true)} />
      <Pick label="Remove from group" names={groups} onPick={hold("group", false)} />
      <Pick label="Give scope" names={scopes} onPick={hold("scope", true)} />
      <Pick label="Take scope" names={scopes} onPick={hold("scope", false)} />
      <Pick label="Set role" names={ROLES.map(({ value }) => value)} onPick={setRole} />
      <Button size="sm" variant="ghost" className="ml-auto" onClick={onClear}>
        Clear
      </Button>
    </div>
  );
}
