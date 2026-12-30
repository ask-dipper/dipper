// A short list of names, such as a note's topics: each one a chip with a way to take it off, and a
// field that adds the next. A name can hold a comma, so only Enter or leaving the field adds one.
import { XIcon } from "lucide-react";
import { useId, useState, type ReactNode } from "react";
import { Input } from "../../../vendor/shadcn/input.tsx";
import { Label } from "../../../vendor/shadcn/label.tsx";

/** The names with one more, unless it is blank or there already. */
function withName(names: readonly string[], typed: string): readonly string[] {
  const name = typed.trim();
  return name === "" || names.includes(name) ? names : [...names, name];
}

interface NamesFieldProps {
  readonly label: string;
  readonly hint: string;
  readonly names: readonly string[];
  /** Names already in use, offered as the person types. */
  readonly known?: readonly string[];
  readonly onChange: (names: readonly string[]) => void;
}

function Names({
  label,
  names,
  onChange,
}: Pick<NamesFieldProps, "label" | "names" | "onChange">): ReactNode {
  return names.length === 0 ? null : (
    <ul aria-label={label} className="flex flex-wrap gap-1.5">
      {names.map((name) => (
        <li
          key={name}
          className="inline-flex min-h-6 max-w-full items-center gap-1 rounded-control bg-sunken pr-1 pl-2.5 text-caption font-medium wrap-anywhere text-fg-2"
        >
          {name}
          <button
            type="button"
            aria-label={`Take off ${name}`}
            className="rounded-chip p-0.5 hover:bg-hover hover:text-foreground"
            onClick={() => {
              onChange(names.filter((each) => each !== name));
            }}
          >
            <XIcon aria-hidden className="size-3.5" />
          </button>
        </li>
      ))}
    </ul>
  );
}

export function NamesField({
  label,
  hint,
  names,
  known = [],
  onChange,
}: NamesFieldProps): ReactNode {
  const id = useId();
  const [typed, setTyped] = useState("");
  const add = (): void => {
    onChange(withName(names, typed));
    setTyped("");
  };
  return (
    <div className="flex min-w-48 flex-1 flex-col gap-1.5">
      <Label htmlFor={id}>{label}</Label>
      <Names {...{ label, names, onChange }} />
      <Input
        id={id}
        list={`${id}-known`}
        placeholder={hint}
        maxLength={240}
        value={typed}
        onChange={(event) => {
          setTyped(event.target.value);
        }}
        onBlur={add}
        onKeyDown={(event) => {
          if (event.key === "Enter" && typed.trim() !== "") {
            // Enter adds the name here. It would save the whole form otherwise.
            event.preventDefault();
            add();
          }
        }}
      />
      <datalist id={`${id}-known`}>
        {known.map((name) => (
          <option key={name} value={name} />
        ))}
      </datalist>
    </div>
  );
}
