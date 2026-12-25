// A section (concept/apps.md#components): a heading over a line across the page, which heads the
// components below it. It has no card and reads nothing, so it is drawn at once. While editing is on,
// the heading is a text box, and a new title goes to the draft like any other gesture.
import type { Component } from "@dipper/core/browser";
import type { ReactNode } from "react";
import { useReportDrawn } from "../../data/ready.tsx";
import { DeleteComponent } from "../edit/delete-component.tsx";
import { TitleBox } from "../edit/title-box.tsx";
import { update, useEdit } from "../../data/app-edit.ts";
import type { Drawing } from "./drawing.ts";

/** The heading's type (DESIGN.md, Title), which the text box keeps so nothing shifts. */
const HEADING = "min-w-0 text-title font-semibold tracking-tight text-foreground";

/** The text box takes the heading's place, with only the ring that says it has focus. */
const BOX = `${HEADING} w-full cursor-text rounded-chip bg-transparent outline-none placeholder:text-fg-2 focus-visible:ring-2 focus-visible:ring-brand`;

interface SectionProps {
  readonly component: Extract<Component, { type: "section" }>;
}

function SectionView({ component }: SectionProps): ReactNode {
  const { id, title } = component;
  useReportDrawn(id, true);
  const edit = useEdit();
  return (
    <section
      data-component={id}
      // The whole section drags the component (layout/edit/handle.ts), but not its text box.
      data-drag-handle
      className="flex h-full min-h-0 min-w-0 flex-col justify-end @3xl:group-data-[editable]/tile:cursor-grab"
    >
      <div className="border-b pb-1.5">
        {edit === undefined ? (
          <h2 className={`${HEADING} wrap-anywhere`}>{title}</h2>
        ) : (
          <div className="flex items-center gap-2">
            <h2 className="flex min-w-0 flex-1">
              <TitleBox
                title={title}
                label="Section title"
                className={BOX}
                onRename={async (next) => edit(update(id, { title: next }))}
              />
            </h2>
            <DeleteComponent component={component} edit={edit} />
          </div>
        )}
      </div>
    </section>
  );
}

export const drawSection = (component: SectionProps["component"]): Drawing => ({
  view: <SectionView component={component} />,
});
