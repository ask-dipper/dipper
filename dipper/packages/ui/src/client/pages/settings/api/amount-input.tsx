// A field for US dollars, with the sign inside it.
import type { ComponentProps, ReactNode } from "react";
import { Input } from "../../../../vendor/shadcn/input.tsx";
import { cn } from "../../../../vendor/shadcn/utils.ts";

interface AmountInputProps extends Omit<ComponentProps<"input">, "onChange" | "value"> {
  readonly value: string;
  readonly onValue: (value: string) => void;
}

export function AmountInput({ className, onValue, ...props }: AmountInputProps): ReactNode {
  return (
    <span className={cn("relative block", className)}>
      <span
        aria-hidden="true"
        className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-[13.5px] text-fg-3"
      >
        $
      </span>
      <Input
        {...props}
        inputMode="decimal"
        autoComplete="off"
        className="h-8 pl-6 text-[13.5px] tabular-nums placeholder:text-fg-3 md:text-[13.5px]"
        onChange={(event) => {
          onValue(event.target.value);
        }}
      />
    </span>
  );
}
