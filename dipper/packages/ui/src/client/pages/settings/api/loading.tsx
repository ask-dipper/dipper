// The page's cards while their settings load, near the size of what replaces them, so the cards
// under them hardly move.
import type { ReactNode } from "react";
import { Block, Shape } from "../../../states/skeleton.tsx";
import { Section } from "../parts.tsx";

/** So many rows of one card. */
export function LoadingRows({ count }: { readonly count: number }): ReactNode {
  return (
    <Shape className="divide-y">
      {Array.from({ length: count }, (_, row) => (
        <div key={row} className="flex items-center gap-4 px-5 py-4">
          <div className="flex flex-1 flex-col gap-2">
            <Block className="h-3.5 w-32" />
            <Block className="h-3 w-44" />
          </div>
          <Block className="h-3.5 w-52" />
          <Block className="h-7 w-24 rounded-control" />
        </div>
      ))}
    </Shape>
  );
}

export function LoadingAi(): ReactNode {
  return (
    <>
      <Section title="Models">
        <Shape className="divide-y">
          {["regular", "fast"].map((role) => (
            <div key={role} className="flex gap-6 px-5 py-4">
              <div className="flex w-44 shrink-0 flex-col gap-2 pt-2">
                <Block className="h-3.5 w-20" />
                <Block className="h-3 w-36" />
              </div>
              <div className="flex flex-1 flex-col gap-2">
                <Block className="h-[55px] rounded-control" />
                <Block className="h-8 w-32 rounded-control" />
              </div>
            </div>
          ))}
          <div className="flex items-start justify-between gap-6 px-5 py-4">
            <div className="flex flex-1 flex-col gap-2.5 py-0.5">
              <Block className="h-3.5 w-60" />
              <Block className="h-3 w-full max-w-lg" />
              <Block className="h-3 w-64" />
            </div>
            <Block className="mt-0.5 h-5 w-9 rounded-full" />
          </div>
        </Shape>
      </Section>
      <Section title="AI providers">
        <LoadingRows count={2} />
      </Section>
      <Section title="Jev">
        <LoadingRows count={1} />
      </Section>
    </>
  );
}
