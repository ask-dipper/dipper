// What the Data page's Columns button opens: every metric, dimension, and segment of the cube,
// and the cubes it joins, as a short list a person can search. A row opens to what its column
// means. It shows no numbers, so it asks Cube for nothing. Columns for other groups are counted
// and never named.
import type { CubeColumn, ListedCube } from "@dipper/core/browser";
import { useState, type ReactNode } from "react";
import { SearchBox } from "../../components/search-box.tsx";
import { ColumnItem } from "./column-item.tsx";
import { Joins } from "./joins.tsx";
import { Restricted } from "./browse-card.tsx";
import { ColumnSection } from "./section.tsx";
import { Segments, type SegmentToggle } from "./segments.tsx";
import { dimensionsOf, findColumns, isCalculated, metricsOf, type Joined } from "./view.ts";

interface ColumnsProps {
  readonly cube: ListedCube;
  /** The cubes joined to it, either way round. */
  readonly joined: readonly Joined[];
  /** Which segments keep the rows, and the way to change that. */
  readonly segments: SegmentToggle;
}

interface GroupProps {
  readonly name: string;
  readonly note?: string;
  readonly columns: readonly CubeColumn[];
  /** The column that is open, by name, and the way to open another. */
  readonly open: string | undefined;
  readonly onOpen: (name: string | undefined) => void;
}

/** One group of columns. One column is open at a time, so the list never grows long. */
function Group({ columns, open, onOpen, ...section }: GroupProps): ReactNode {
  return (
    <ColumnSection {...section}>
      {columns.map((column) => (
        <ColumnItem
          key={column.name}
          column={column}
          open={open === column.name}
          onToggle={() => {
            onOpen(open === column.name ? undefined : column.name);
          }}
        />
      ))}
    </ColumnSection>
  );
}

export function Columns({ cube, joined, segments }: ColumnsProps): ReactNode {
  const [words, setWords] = useState("");
  const [open, setOpen] = useState<string>();
  const found = findColumns(cube, joined, words);
  const metrics = metricsOf(found.columns);
  const groups = { open, onOpen: setOpen };
  return (
    <aside aria-label="Columns" className="flex min-h-0 flex-1 flex-col">
      <div className="border-b p-2">
        <SearchBox label="Find a column" words={words} onWords={setWords} />
      </div>
      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto px-1 pb-2">
        {found.none ? (
          <p className="px-2 pt-3 text-[13px] text-fg-2">Nothing matches “{words.trim()}”.</p>
        ) : null}
        <Group
          name="Metrics"
          columns={metrics.filter((column) => !isCalculated(column))}
          {...groups}
        />
        <Group
          name="Calculated metrics"
          note="Worked out from other metrics, so not shown in the rows."
          columns={metrics.filter(isCalculated)}
          {...groups}
        />
        <Group name="Dimensions" columns={dimensionsOf(found.columns)} {...groups} />
        <Segments segments={found.segments} {...segments} />
        <Joins joined={found.joined} />
        {words.trim() === "" ? (
          <div className="pt-3">
            <Restricted count={cube.restrictedColumns} noun="column" />
          </div>
        ) : null}
      </div>
    </aside>
  );
}
