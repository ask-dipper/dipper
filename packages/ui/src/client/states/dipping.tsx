// Fill the available page beside the chat and below the bars. Before the shell mounts,
// the whole viewport is available instead.
import type { ReactNode } from "react";
import { Bird } from "../brand/bird.tsx";

export function Dipping({
  label = "Dipping into the numbers…",
  standalone = false,
} = {}): ReactNode {
  return (
    <div
      role="status"
      className={`flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center text-sm text-fg-2 ${standalone ? "min-h-dvh" : ""}`}
    >
      <Bird size={64} working />
      <span>{label}</span>
    </div>
  );
}
