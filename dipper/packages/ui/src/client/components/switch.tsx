// An on or off setting that takes effect as it is switched.
import { Switch as RadixSwitch } from "radix-ui";
import type { ComponentProps, ReactNode } from "react";
import { cn } from "../../vendor/shadcn/utils.ts";

export function Switch({
  className,
  ...props
}: ComponentProps<typeof RadixSwitch.Root>): ReactNode {
  return (
    <RadixSwitch.Root
      className={cn(
        "relative h-5 w-9 shrink-0 cursor-pointer rounded-full bg-fg-3 transition-colors outline-none after:absolute after:-inset-1.5 focus-visible:ring-[3px] focus-visible:ring-ring disabled:cursor-default disabled:opacity-50 aria-disabled:cursor-default aria-disabled:opacity-50 data-[state=checked]:bg-primary",
        className,
      )}
      {...props}
    >
      <RadixSwitch.Thumb className="block size-4 translate-x-0.5 rounded-full bg-card shadow-card transition-transform motion-reduce:transition-none data-[state=checked]:translate-x-[18px]" />
    </RadixSwitch.Root>
  );
}
