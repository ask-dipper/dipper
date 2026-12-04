import type { ReactNode } from "react";
import { useRefreshedAt } from "../data/refresh.ts";
import "./home-sky.css";

/** The page-wide sky and sun follow the viewer's clock, not the workspace calendar. */
export function HomeSky({
  children,
  now,
}: {
  readonly children: ReactNode;
  readonly now?: Date | undefined;
}): ReactNode {
  const at = useRefreshedAt(now === undefined ? 60_000 : undefined);
  const hour = (now ?? new Date(at)).getHours();
  const sky = hour < 5 || hour >= 17 ? "dusk" : hour < 12 ? "morning" : "noon";
  return (
    <div data-sky={sky} className="home-sky flex-1">
      {children}
    </div>
  );
}
