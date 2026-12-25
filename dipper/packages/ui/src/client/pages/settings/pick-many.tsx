// A person's groups or scopes, or a group's scopes, as one list to tick. Each tick is a change
// of its own. A name the list lacks can be added after saying what it is for.
import { ChevronDownIcon } from "lucide-react";
import { useState, type ReactNode } from "react";
import { Button } from "../../../vendor/shadcn/button.tsx";
import { Checkbox } from "../../../vendor/shadcn/checkbox.tsx";
import { Input } from "../../../vendor/shadcn/input.tsx";
import { Label } from "../../../vendor/shadcn/label.tsx";
import { Popover, PopoverContent, PopoverTrigger } from "../../../vendor/shadcn/popover.tsx";
import type { Holding } from "../../stack-api.ts";
import { ABOUT_LIMIT } from "./about.tsx";
import type { Change, Draw } from "./access-changes.ts";
import { holds } from "./access-patches.ts";

export interface PickOption {
  readonly name: string;
  readonly description?: string | undefined;
  /** Why the person holds it whatever is ticked here, such as "Comes with a group". */
  readonly fixed?: string | undefined;
}

type Recipient =
  | { readonly kind: Holding["kind"]; readonly email: string }
  | { readonly kind: "scope"; readonly group: string };

interface PickManyProps {
  /** Whose and what, for screen readers: "Groups of sam@acme.com". */
  readonly label: string;
  readonly recipient: Recipient;
  readonly options: readonly PickOption[];
  readonly held: readonly string[];
  readonly disabled: boolean;
  readonly change: Change;
  readonly draw: Draw;
}

/** The names access.yaml takes for a group or a scope. */
export const NAME = /^[a-z][a-z0-9_]{0,39}$/;

const holdingOf = (recipient: Recipient, name: string): Holding =>
  "email" in recipient
    ? { kind: recipient.kind, name, people: [recipient.email] }
    : { kind: recipient.kind, name, groups: [recipient.group] };

export function PickMany({
  label,
  recipient,
  options,
  held,
  disabled,
  change,
  draw,
}: PickManyProps): ReactNode {
  const [open, setOpen] = useState(false);
  const shown = options.filter(({ name, fixed }) => held.includes(name) || fixed !== undefined);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label={label}
          disabled={disabled}
          className="flex min-h-8 w-full items-start justify-between gap-2 rounded-control border px-2 py-1 text-left text-label hover:bg-hover disabled:opacity-60"
        >
          <span className="flex flex-wrap gap-1">
            {shown.length === 0 ? <span className="py-0.5 text-fg-3">None</span> : null}
            {shown.map(({ name, fixed }) => (
              <span
                key={name}
                title={fixed}
                className={
                  fixed === undefined
                    ? "rounded-full bg-selected px-2 py-0.5 font-medium text-foreground"
                    : "rounded-full border border-dashed px-2 py-0.5 text-fg-2"
                }
              >
                {name}
              </span>
            ))}
          </span>
          <ChevronDownIcon aria-hidden="true" className="mt-1 size-3.5 shrink-0 text-fg-3" />
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="flex w-72 flex-col gap-3 p-3">
        <Choices
          noun={recipient.kind}
          options={options}
          held={held}
          onToggle={(name, on) => {
            const target = holdingOf(recipient, name);
            draw(holds(target, on), async (api) => api.setHolding(target, on));
          }}
          onCreate={(name, description) => {
            setOpen(false);
            const target = holdingOf(recipient, name);
            void change(["create holding", target], async (api) =>
              api.createHolding(target, description),
            );
          }}
        />
      </PopoverContent>
    </Popover>
  );
}

interface ChoicesProps {
  readonly noun: Holding["kind"];
  readonly options: readonly PickOption[];
  readonly held: readonly string[];
  readonly onToggle: (name: string, on: boolean) => void;
  readonly onCreate: (name: string, description: string) => void;
}

function Choices({ noun, options, held, onToggle, onCreate }: ChoicesProps): ReactNode {
  const [typed, setTyped] = useState("");
  const wanted = typed.trim().toLowerCase();
  const matching = options.filter(({ name }) => name.includes(wanted));
  const isNew = NAME.test(wanted) && !options.some(({ name }) => name === wanted);
  return (
    <>
      <Input
        className="h-8"
        aria-label={`Find or add a ${noun}`}
        placeholder={`Find or add a ${noun}`}
        value={typed}
        onChange={(event) => {
          setTyped(event.target.value);
        }}
      />
      <ul className="-m-1 flex max-h-56 flex-col gap-2.5 overflow-y-auto p-1">
        {matching.map((option) => (
          <Option
            key={option.name}
            option={option}
            checked={held.includes(option.name)}
            onToggle={onToggle}
          />
        ))}
        {matching.length === 0 && !isNew ? (
          <li className="text-label text-fg-3">No {noun} by that name.</li>
        ) : null}
      </ul>
      {isNew ? <NewName noun={noun} name={wanted} onCreate={onCreate} /> : null}
    </>
  );
}

interface OptionProps {
  readonly option: PickOption;
  readonly checked: boolean;
  readonly onToggle: (name: string, on: boolean) => void;
}

function Option({ option, checked, onToggle }: OptionProps): ReactNode {
  const { name, description, fixed } = option;
  const id = `pick-${name}`;
  return (
    <li className="flex items-start gap-2.5">
      <Checkbox
        id={id}
        className="mt-0.5"
        checked={checked || fixed !== undefined}
        disabled={fixed !== undefined && !checked}
        onCheckedChange={(on) => {
          onToggle(name, on === true);
        }}
      />
      <Label htmlFor={id} className="flex-col items-start gap-0.5 text-label">
        {name}
        <span className="leading-snug font-normal text-fg-2">
          {fixed !== undefined && !checked ? fixed : description}
        </span>
      </Label>
    </li>
  );
}

interface NewNameProps {
  readonly noun: "group" | "scope";
  readonly name: string;
  readonly onCreate: (name: string, description: string) => void;
}

/** A name nothing has yet: it is added only once the person says what it is for and confirms. */
function NewName({ noun, name, onCreate }: NewNameProps): ReactNode {
  const [about, setAbout] = useState("");
  return (
    <form
      className="flex flex-col gap-2 border-t pt-3"
      onSubmit={(event) => {
        event.preventDefault();
        onCreate(name, about.trim());
      }}
    >
      <p className="text-label text-fg-2">
        There is no {noun} <strong className="text-foreground">{name}</strong> yet. Add it?
      </p>
      <Input
        className="h-8"
        aria-label={`What ${name} is for`}
        placeholder={noun === "group" ? "What the group is for" : "What the scope shows"}
        maxLength={ABOUT_LIMIT}
        value={about}
        onChange={(event) => {
          setAbout(event.target.value);
        }}
      />
      <Button type="submit" size="sm" disabled={about.trim() === ""}>
        Add the {noun} {name}
      </Button>
    </form>
  );
}
