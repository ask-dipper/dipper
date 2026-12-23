// The Data page's Joins: the cubes joined to the one on screen, either way round, so a person sees
// which cubes a query can read together. Each opens that cube on the page.
import type { ReactNode } from "react";
import { CubeIcon } from "../../components/cube-icon.tsx";
import { Link } from "../../navigation/router.tsx";
import { ColumnSection } from "./section.tsx";
import { cubePath, relationshipText, type Joined } from "./view.ts";

function JoinItem({ joined }: { joined: Joined }): ReactNode {
  const { cube, relationship, theirs } = joined;
  return (
    <li className="flex flex-col gap-0.5 px-2 py-1.5">
      <div className="flex items-baseline justify-between gap-3">
        <Link
          href={cubePath(cube.name)}
          className="flex min-w-0 items-center gap-2 text-[13.5px] font-medium text-foreground hover:underline"
        >
          <CubeIcon name={cube.icon} className="size-3.5 shrink-0 text-fg-3" />
          <span className="truncate">{cube.title}</span>
        </Link>
        <span className="shrink-0 text-[12px] text-fg-3">{relationshipText(relationship)}</span>
      </div>
      {theirs ? (
        <p className="pl-[22px] text-[12.5px] text-fg-3">
          Joins this cube, so its queries can read these columns.
        </p>
      ) : null}
    </li>
  );
}

export function Joins({ joined }: { joined: readonly Joined[] }): ReactNode {
  return (
    <ColumnSection name="Joins">
      {joined.map((each) => (
        <JoinItem key={each.cube.name} joined={each} />
      ))}
    </ColumnSection>
  );
}
