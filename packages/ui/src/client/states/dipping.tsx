// What an app's or hub's page shows while it opens: the bird dipping for the numbers, with a warm
// line (concept/interface.md, "One bird per area of the screen"; DESIGN.md, "Bird and water"). The
// tiles then draw their own loading blocks as each dataset loads. For someone who asked for less
// motion, the bird holds a tilt, as it does in the chat.
import type { ReactNode } from "react";
import { Bird } from "../brand/bird.tsx";

export function Dipping(): ReactNode {
  return (
    <div role="status" className="flex items-center gap-3 p-6 text-[14px] text-fg-2">
      <Bird size={40} working />
      <span>Dipping into the numbers…</span>
    </div>
  );
}
