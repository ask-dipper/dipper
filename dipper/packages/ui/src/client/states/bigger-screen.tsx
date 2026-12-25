import type { ReactNode } from "react";
import { Pond } from "../brand/pond.tsx";
import { usePageTitle } from "./title.ts";

export function BiggerScreen(): ReactNode {
  usePageTitle("Open on a computer");
  return (
    <main className="flex min-h-dvh flex-col items-center justify-center p-6 text-center text-balance">
      <Pond />
      <h1 className="mt-6 max-w-xs text-display leading-[1.2] font-bold tracking-tight">
        Dipper works on bigger screens!
      </h1>
      <p className="mt-3 max-w-70 text-body text-fg-2">
        Open this link on a laptop or desktop to continue.
      </p>
    </main>
  );
}
