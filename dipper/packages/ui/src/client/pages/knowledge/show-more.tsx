import type { ReactNode } from "react";
import { Button } from "../../../vendor/shadcn/button.tsx";
import { Problem } from "../../states/problem.tsx";
import type { Listing } from "./listing.ts";

/** The end of a list that goes on. */
export function ShowMore({ busy, problem, read }: Listing<unknown>["more"]): ReactNode {
  return (
    <div className="flex flex-col items-center gap-2">
      <Button size="sm" variant="ghost" disabled={busy} onClick={read}>
        Show more
      </Button>
      <Problem text={problem} />
    </div>
  );
}
