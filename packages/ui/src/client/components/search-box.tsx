import { SearchIcon } from "lucide-react";
import type { ReactNode } from "react";
import { Input } from "../../vendor/shadcn/input.tsx";
import { cn } from "../../vendor/shadcn/utils.ts";

interface SearchBoxProps {
  readonly label: string;
  readonly words: string;
  readonly onWords: (words: string) => void;
  readonly className?: string;
  readonly size?: "small" | "medium" | "large";
}

const SIZES = {
  small: "h-8 pl-8 text-[13px] md:text-[13px]",
  medium: "h-9 pl-9 text-[13.5px] md:text-[13.5px]",
  large: "h-11 pl-10 text-[14px] md:text-[14px]",
};

/** A named field that narrows a list as the person types. */
export function SearchBox({
  label,
  words,
  onWords,
  className,
  size = "small",
}: SearchBoxProps): ReactNode {
  return (
    <div className={cn("relative min-w-0", className)}>
      <SearchIcon
        aria-hidden="true"
        className={cn(
          "pointer-events-none absolute top-1/2 -translate-y-1/2 text-fg-3",
          size === "large" ? "left-3.5 size-[18px]" : "left-2.5 size-4",
        )}
      />
      <Input
        type="search"
        aria-label={label}
        placeholder={label}
        className={cn(
          "w-full rounded-control bg-card placeholder:text-fg-3 dark:bg-card",
          SIZES[size],
        )}
        value={words}
        onChange={(event) => {
          onWords(event.target.value);
        }}
      />
    </div>
  );
}
