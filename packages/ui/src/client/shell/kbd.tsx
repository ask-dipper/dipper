// A key's name, drawn as a small key cap, for hints beside rows and in the list of shortcuts.
import type { ReactNode } from "react";

export function Kbd({ children }: { readonly children: ReactNode }): ReactNode {
  return (
    <kbd className="inline-flex h-5 min-w-5 items-center justify-center rounded-md border bg-card px-1.5 font-sans text-[11px] font-medium text-fg-3">
      {children}
    </kbd>
  );
}
