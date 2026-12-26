// A group's or a scope's "⋯" menu on Groups and scopes (concept/access.md#renaming-and-removing-a-group,
// concept/access.md#renaming-and-removing-a-scope): rename it or remove it. Each changes every file
// that names it in one commit, so each asks first in a dialog, and a refusal, such as a file to
// change by hand first, shows there.
import { counted } from "../../data/format.ts";
import { PencilLineIcon, Trash2Icon } from "lucide-react";
import { useState, type ReactNode } from "react";
import { DropdownMenuItem } from "../../../vendor/shadcn/dropdown-menu.tsx";
import { MENU_ITEM, MoreMenu } from "../../components/more-menu.tsx";
import { Input } from "../../../vendor/shadcn/input.tsx";
import type { Named, PeopleCommands } from "../../stack-api.ts";
import { ActionDialog } from "../../components/action-dialog.tsx";
import { NAME } from "./pick-many.tsx";

export interface NamedMenuProps {
  readonly named: Named;
  /** How many people are in the group, or hold the scope directly or through a group. */
  readonly holders: number;
  /** Every group and scope name, which a new name can't take. */
  readonly taken: readonly string[];
  readonly api: PeopleCommands;
  /** Reads the list again once a change is made. */
  readonly onChanged: () => void;
}

export function NamedMenu(props: NamedMenuProps): ReactNode {
  const [open, setOpen] = useState<"rename" | "remove">();
  const close = (): void => {
    setOpen(undefined);
  };
  return (
    <>
      <MoreMenu label={`More for ${props.named.name}`} menuClassName="w-44">
        <DropdownMenuItem
          className={MENU_ITEM}
          onSelect={() => {
            setOpen("rename");
          }}
        >
          <PencilLineIcon className="size-4" />
          Rename…
        </DropdownMenuItem>
        <DropdownMenuItem
          className={MENU_ITEM}
          variant="destructive"
          onSelect={() => {
            setOpen("remove");
          }}
        >
          <Trash2Icon className="size-4" />
          Remove…
        </DropdownMenuItem>
      </MoreMenu>
      {open === "rename" ? <Rename {...props} onClose={close} /> : null}
      {open === "remove" ? <Remove {...props} onClose={close} /> : null}
    </>
  );
}

type DialogProps = NamedMenuProps & { readonly onClose: () => void };

const RENAMES = {
  group:
    "Dipper changes the name in every file that names it, in one commit: access.yaml, apps and hubs shared with it, events, skills, and the Cube model's access policies.",
  scope:
    "Everyone who holds it keeps it under the new name. Dipper changes the name in access.yaml and in the Cube model's access policies, in one commit.",
} as const;

function Rename({ named, taken, api, onChanged, onClose }: DialogProps): ReactNode {
  const [to, setTo] = useState(named.name);
  const why = renameProblem(to, named.name, taken);
  return (
    <ActionDialog
      title={`Rename ${named.name}`}
      description={RENAMES[named.kind]}
      submit={{ label: "Rename", busy: "Renaming…" }}
      disabled={why !== undefined}
      onSubmit={async () => {
        await api.renameNamed(named, to);
        onChanged();
      }}
      onClose={onClose}
    >
      <label className="flex flex-col gap-1.5 text-label font-medium">
        New name
        <Input
          className="h-9"
          value={to}
          aria-invalid={why !== undefined && to !== named.name}
          onChange={(event) => {
            setTo(event.target.value.toLowerCase());
          }}
        />
        <span className="text-caption font-normal text-fg-3">
          {to === named.name || why === undefined
            ? "Lowercase letters, digits, and underscores, starting with a letter."
            : why}
        </span>
      </label>
    </ActionDialog>
  );
}

/** Why the name can't be taken, or undefined when it can. */
function renameProblem(to: string, name: string, taken: readonly string[]): string | undefined {
  if (to === name) {
    return "That is its name now.";
  }
  if (!NAME.test(to)) {
    return "Use lowercase letters, digits, and underscores, starting with a letter.";
  }
  if (["everyone", "dipper", "pii", "warehouse", ...taken].includes(to)) {
    return `${to} is taken. Pick another name.`;
  }
  return undefined;
}

const plural = (count: number, one: string, many: string): string =>
  `The ${counted(count, one, many)}`;

/** What removing the group or the scope does, in a sentence or two. */
function removing({ kind, name }: Named, holders: number): string {
  if (kind === "scope") {
    const who =
      holders === 0
        ? "Nobody holds it now."
        : `${plural(holders, "person who holds it", "people who hold it")} no longer will.`;
    return `${who} Dipper takes ${name} out of access.yaml, in one commit. If a cube's access policy names it, Dipper says which file to change first.`;
  }
  const who =
    holders === 0
      ? `Nobody is in ${name}.`
      : `${plural(holders, "person in it stops", "people in it stop")} seeing what only ${name} opened.`;
  return `${who} An app or hub shared only with ${name} then shows just to its owner and admins. Dipper takes the group out of every file that names it, in one commit.`;
}

function Remove({ named, holders, api, onChanged, onClose }: DialogProps): ReactNode {
  return (
    <ActionDialog
      title={`Remove ${named.name}?`}
      description={removing(named, holders)}
      submit={{ label: `Remove ${named.name}`, busy: "Removing…" }}
      destructive
      onSubmit={async () => {
        await api.removeNamed(named);
        onChanged();
      }}
      onClose={onClose}
    />
  );
}
