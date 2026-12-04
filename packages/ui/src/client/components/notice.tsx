import type { ReactNode } from "react";

/** A line above a page: why a first gesture failed, or what a hub's publish said. */
export function Notice({ text }: { text: string | undefined }): ReactNode {
  return text === undefined ? null : (
    <p role="status" className="mx-6 mt-4 rounded-card bg-info-bg px-4 py-2.5 text-[13px]">
      {text}
    </p>
  );
}
