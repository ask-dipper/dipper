// Selects several values as one change to a Cube input.
import { ChevronDownIcon } from "lucide-react";
import { useId, useState, type ReactNode } from "react";
import Type from "typebox";
import { Value } from "typebox/value";
import { Button } from "../../vendor/shadcn/button.tsx";
import { Checkbox } from "../../vendor/shadcn/checkbox.tsx";
import { Label } from "../../vendor/shadcn/label.tsx";
import { Popover, PopoverContent, PopoverTrigger } from "../../vendor/shadcn/popover.tsx";
import { PILL, PillName } from "./fields.tsx";

const Selection = Type.Array(Type.String());

interface Props {
  readonly label: string;
  readonly value: unknown;
  readonly options: readonly string[];
  readonly loading: boolean;
  readonly onChange: (value: string[] | null) => void;
}

export function MultipleChoice({ label, value, options, loading, onChange }: Props): ReactNode {
  const current = Value.Check(Selection, value) ? value : [];
  const [open, setOpen] = useState(false);
  const [chosen, setChosen] = useState<readonly string[]>([]);
  const choices = [...new Set([...current, ...options])];
  const summary = current.length < 2 ? (current[0] ?? "All") : `${String(current.length)} selected`;
  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        if (next) {
          setChosen(current);
        }
        setOpen(next);
      }}
    >
      <PopoverTrigger asChild>
        <button type="button" className={PILL} aria-label={`${label}, ${summary}`}>
          <PillName>{label}</PillName>
          <span className="truncate text-[13px]">{summary}</span>
          <ChevronDownIcon className="size-3" aria-hidden />
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="flex w-64 flex-col gap-3 p-3">
        <ChoiceList
          label={label}
          loading={loading}
          choices={choices}
          chosen={chosen}
          onChange={setChosen}
        />
        <div className="flex justify-end gap-2">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={chosen.length === 0}
            onClick={() => {
              setChosen([]);
            }}
          >
            Clear
          </Button>
          <Button
            type="button"
            size="sm"
            onClick={() => {
              onChange(chosen.length === 0 ? null : [...chosen]);
              setOpen(false);
            }}
          >
            Apply
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  );
}

interface ListProps {
  readonly label: string;
  readonly loading: boolean;
  readonly choices: readonly string[];
  readonly chosen: readonly string[];
  readonly onChange: (chosen: readonly string[]) => void;
}

function ChoiceList({ label, loading, choices, chosen, onChange }: ListProps): ReactNode {
  const id = useId();
  return (
    <fieldset className="flex max-h-60 flex-col gap-2 overflow-y-auto">
      <legend className="sr-only">{label}</legend>
      {loading ? <p className="text-sm text-fg-3">Loading…</p> : null}
      {choices.map((choice, index) => {
        const inputId = `${id}-${String(index)}`;
        return (
          <div key={choice} className="flex items-center gap-2">
            <Checkbox
              id={inputId}
              checked={chosen.includes(choice)}
              onCheckedChange={(checked) => {
                onChange(
                  checked === true ? [...chosen, choice] : chosen.filter((each) => each !== choice),
                );
              }}
            />
            <Label htmlFor={inputId}>{choice}</Label>
          </div>
        );
      })}
    </fieldset>
  );
}
