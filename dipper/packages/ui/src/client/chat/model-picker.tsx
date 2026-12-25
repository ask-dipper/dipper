import { ChevronDownIcon } from "lucide-react";
import type { ReactNode } from "react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "../../vendor/shadcn/dropdown-menu.tsx";
import { MENU, MENU_ITEM } from "../components/more-menu.tsx";
import type { ModelControl } from "./chat-controller.ts";
import { PI_MODELS } from "./pi-models.ts";
import { thinkingLabel } from "./thinking-picker.tsx";

export function ModelPicker({ id, choices, select, disabled }: ModelControl): ReactNode {
  const name = PI_MODELS.get(id)?.name ?? id;
  if (disabled || choices.length === 1) {
    return (
      <span
        title={disabled ? `${name} · Start a new chat to change models` : name}
        className="truncate px-2 text-caption font-medium text-fg-2"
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
          className="flex h-7 min-w-0 items-center gap-1 rounded-full px-2 text-caption font-medium text-fg-2 hover:bg-hover hover:text-foreground focus-visible:bg-hover"
        >
          <span className="truncate">{name}</span>
          <ChevronDownIcon aria-hidden className="size-3 shrink-0 opacity-70" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent side="top" align="start" sideOffset={8} className={MENU}>
        <DropdownMenuRadioGroup value={id} onValueChange={select}>
          {choices.map(({ id: option, thinking }) => {
            const model = PI_MODELS.get(option);
            if (!model) {
              return null;
            }
            return (
              <DropdownMenuRadioItem key={option} value={option} className={`${MENU_ITEM} pl-8`}>
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="truncate font-medium">{model.name}</span>
                  {thinking && (
                    <span className="truncate text-caption text-fg-3">
                      {thinkingLabel(thinking.default)}
                    </span>
                  )}
                </span>
              </DropdownMenuRadioItem>
            );
          })}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
