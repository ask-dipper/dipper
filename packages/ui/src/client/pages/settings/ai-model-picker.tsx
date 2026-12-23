// Chooses an AI model by name. A provider can list hundreds, so the list opens with a search.
import type { AiModel, AiProvider } from "@dipper/core/browser";
import { ChevronDownIcon } from "lucide-react";
import { useState, type ReactNode } from "react";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "../../../vendor/shadcn/command.tsx";
import { Popover, PopoverContent, PopoverTrigger } from "../../../vendor/shadcn/popover.tsx";

const PRICE = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  maximumFractionDigits: 3,
  trailingZeroDisplay: "stripIfInteger",
});

/** List prices, such as "$2 in, $10 out". */
const pricesOf = ({ inputUsd, outputUsd }: AiModel): string =>
  `${PRICE.format(inputUsd)} in, ${PRICE.format(outputUsd)} out`;

interface AiModelPickerProps {
  /** The providers with a key, whose models can answer. */
  readonly providers: readonly AiProvider[];
  readonly value: string | undefined;
  readonly disabled: boolean;
  readonly onChange: (model: string) => void;
}

export function AiModelPicker({
  providers,
  value,
  disabled,
  onChange,
}: AiModelPickerProps): ReactNode {
  const [open, setOpen] = useState(false);
  const chosen = providers.flatMap(({ models }) => models).find(({ id }) => id === value);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label="AI model"
          disabled={disabled}
          className="flex min-h-8 w-full max-w-sm items-center justify-between gap-2 rounded-control border px-2.5 py-1 text-left text-[13px] text-foreground hover:bg-hover disabled:opacity-60"
        >
          <span className="min-w-0 truncate">{chosen?.name ?? value ?? "Choose an AI model"}</span>
          <ChevronDownIcon aria-hidden="true" className="size-3.5 shrink-0 text-fg-3" />
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-96 p-0">
        <Command>
          <CommandInput placeholder="Find a model" />
          <CommandList>
            <CommandEmpty>No model by that name.</CommandEmpty>
            {providers.map(({ id: provider, name, models }) => (
              <CommandGroup key={provider} heading={`${name}, per million tokens`}>
                {models.map((model) => (
                  <CommandItem
                    key={model.id}
                    value={`${model.name} ${model.id}`}
                    onSelect={() => {
                      onChange(model.id);
                      setOpen(false);
                    }}
                  >
                    <span className="min-w-0 flex-1 truncate">{model.name}</span>
                    <span className="shrink-0 text-[12px] text-fg-3 tabular-nums">
                      {pricesOf(model)}
                    </span>
                  </CommandItem>
                ))}
              </CommandGroup>
            ))}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}
