// Page loading (concept/interface.md, “One bird per area of the screen”). Before the shell
// mounts the whole viewport is available. Bird handles reduced motion (DESIGN.md, Stillness Rule).
import type { ReactNode } from "react";
import { Bird } from "../brand/bird.tsx";

export function Dipping({
  label = "Dipping into the numbers…",
  standalone = false,
} = {}): ReactNode {
  return (
    <div
      role="status"
      className={`flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center text-body text-fg-2 ${standalone ? "min-h-dvh" : ""}`}
    >
      <Bird size={64} working />
      <span>{label}</span>
    </div>
  );
}
