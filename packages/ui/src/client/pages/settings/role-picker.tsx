// A person's role and admin flag as one button, which opens a list: one role to pick, and Admin
// to tick under it. Adding a person picks only a role. It looks like the groups and scopes pickers beside it (pick-many.tsx), and
// each change is saved as it is made.
import { ChevronDownIcon } from "lucide-react";
import { useState, type FocusEvent, type ReactNode } from "react";
import { Checkbox } from "../../../vendor/shadcn/checkbox.tsx";
import { Label } from "../../../vendor/shadcn/label.tsx";
import { Popover, PopoverContent, PopoverTrigger } from "../../../vendor/shadcn/popover.tsx";
import { RadioGroup, RadioGroupItem } from "../../../vendor/shadcn/radio-group.tsx";
import type { Role } from "../../stack-api.ts";

export const ROLES: readonly { readonly value: Role; readonly label: string; about: string }[] = [
  { value: "viewer", label: "Viewer", about: "Opens apps and asks questions" },
  { value: "editor", label: "Editor", about: "Also makes and changes apps" },
  { value: "developer", label: "Developer", about: "Also builds the data and metrics" },
];

export const roleOf = (value: string): Role =>
  ROLES.find((role) => role.value === value)?.value ?? "viewer";

export interface RolePickerProps {
  /** Whose, for screen readers: "Role of sam@acme.com". */
  readonly label: string;
  readonly role: Role;
  readonly onRole: (role: Role) => void;
  /** Whether they are an admin. Left out, with `onAdmin`, where only a role is picked. */
  readonly admin?: boolean;
  readonly onAdmin?: ((admin: boolean) => void) | undefined;
}

export function RolePicker(props: RolePickerProps): ReactNode {
  const { label, role, admin = false, onRole, onAdmin } = props;
  const [open, setOpen] = useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label={label}
          className="flex min-h-8 w-full min-w-32 items-start justify-between gap-2 rounded-control border px-2 py-1 text-left text-[13px] hover:bg-hover"
        >
          <span className="flex flex-wrap items-center gap-1">
            <span className="px-1 py-0.5 text-foreground">
              {ROLES.find(({ value }) => value === role)?.label ?? role}
            </span>
            {admin ? (
              <span className="rounded-full bg-selected px-2 py-0.5 font-medium text-foreground">
                Admin
              </span>
            ) : null}
          </span>
          <ChevronDownIcon aria-hidden="true" className="mt-1 size-3.5 shrink-0 text-fg-3" />
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="flex w-72 flex-col gap-3 p-3">
        <Roles label={label} role={role} onRole={onRole} />
        {onAdmin === undefined ? null : <Admin label={label} admin={admin} onAdmin={onAdmin} />}
      </PopoverContent>
    </Popover>
  );
}

interface AdminProps {
  readonly label: string;
  readonly admin: boolean;
  readonly onAdmin: (admin: boolean) => void;
}

/** The admin flag, under the roles and apart from them, since it goes with any role. */
function Admin({ label, admin, onAdmin }: AdminProps): ReactNode {
  const id = `admin-${label}`;
  return (
    <span className="flex items-start gap-2.5 border-t pt-3">
      <Checkbox
        id={id}
        className="mt-0.5"
        checked={admin}
        onCheckedChange={(on) => {
          onAdmin(on === true);
        }}
      />
      <Label htmlFor={id} className="flex-col items-start gap-0.5 text-[13px]">
        Admin
        <span className="leading-snug font-normal text-fg-2">
          Manages people, groups, and scopes, with any role
        </span>
      </Label>
    </span>
  );
}

/**
 * Keeps Radix from picking the role an arrow key lands on: a pick here is saved at once, so
 * reading down the list would give each role in turn. Space or a click picks.
 */
const stayUnpicked = (event: FocusEvent): void => {
  event.preventDefault();
};

/** The roles, one of which is picked. */
function Roles({ label, role, onRole }: Pick<RolePickerProps, "label" | "role" | "onRole">) {
  return (
    <RadioGroup
      aria-label="Role"
      className="gap-2.5"
      value={role}
      onValueChange={(picked) => {
        onRole(roleOf(picked));
      }}
    >
      {ROLES.map(({ value, label: name, about }) => (
        <span key={value} className="flex items-start gap-2.5">
          <RadioGroupItem
            id={`${label}-${value}`}
            value={value}
            className="mt-0.5"
            onFocus={stayUnpicked}
          />
          <Label htmlFor={`${label}-${value}`} className="flex-col items-start gap-0.5 text-[13px]">
            {name}
            <span className="leading-snug font-normal text-fg-2">{about}</span>
          </Label>
        </span>
      ))}
    </RadioGroup>
  );
}
