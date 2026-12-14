import { CheckIcon, ChevronDownIcon } from "lucide-react";
import type { ReactNode } from "react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "../../vendor/shadcn/dropdown-menu.tsx";
import { MENU, MENU_ITEM } from "../components/more-menu.tsx";
import type { ModelControl } from "./chat-controller.ts";

function label(id: string): string {
  const match = /^gpt-(\d+(?:\.\d+)?)-(astra|sol)$/.exec(id);
  return match?.[1] !== undefined ? `${match[2] === "astra" ? "Astra" : "Sol"} ${match[1]}` : id;
}

export function ModelPicker({ id, choices, select, disabled }: ModelControl): ReactNode {
  const name = label(id);
  if (disabled || choices.length === 1) {
    return (
      <span
        title={disabled ? `${id} · Start a new chat to change models` : id}
        className="truncate px-2 text-[12px] font-medium text-fg-2"
      >
        {name}
      </span>
    );
  }
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          aria-label={`Model: ${name}`}
          title={id}
          className="flex h-7 min-w-0 items-center gap-1 rounded-full px-2 text-[12px] font-medium text-fg-2 hover:bg-hover hover:text-foreground focus-visible:bg-hover"
        >
          <span className="truncate">{name}</span>
          <ChevronDownIcon aria-hidden className="size-3 shrink-0 opacity-70" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent side="top" align="start" sideOffset={8} className={MENU}>
        {choices.map((option) => (
          <DropdownMenuItem
            key={option}
            className={MENU_ITEM}
            onSelect={() => {
              select(option);
            }}
          >
            <span className="flex min-w-0 flex-1 flex-col">
              <span className="truncate font-medium">{label(option)}</span>
              {label(option) !== option && (
                <span className="truncate text-[12px] text-fg-3">{option}</span>
              )}
            </span>
            {id === option && <CheckIcon aria-label="Selected" className="size-4" />}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
