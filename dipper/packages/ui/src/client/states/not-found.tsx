// What an address with no page shows.
import type { ReactNode } from "react";
import { NotHerePage } from "./not-here.tsx";

export function NotFoundPage(): ReactNode {
  return (
    <NotHerePage
      reason="The link may be old, or the address has a typo."
      action={{ label: "Go to Home", href: "/" }}
    />
  );
}
