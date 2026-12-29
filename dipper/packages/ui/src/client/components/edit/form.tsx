// What the Edit menu holds for a component (concept/apps.md#hand-edits): its title, and whatever
// else its kind takes by hand. Each change is the component.update op the agent sends.
import { scatter, type AxisEnds, type Component, type DatasetResult } from "@dipper/core/browser";
import type { ReactNode } from "react";
import { loadedValue, useDataset } from "../dataset.ts";
import type { SendOp } from "../../data/app-edit.ts";
import { ComponentSettings } from "./custom-settings.tsx";
import { AxisBounds, axesTitle, takesAxes } from "./axis-bounds.tsx";
import { AxisScales } from "./axis-scales.tsx";
import { shownFields, type ShownField } from "./fields.ts";
import { FieldList, fieldsTitle } from "./field-list.tsx";
import { KpiFormat } from "./formats.tsx";
import { CardActions } from "./card-actions.tsx";
import { KpiOptions } from "./kpi-options.tsx";
import { NoteText } from "./note-text.tsx";
import { ReferenceLinesPart, takesLines } from "./reference-lines.tsx";
import { ScatterLines } from "./scatter-lines.tsx";
import { SectionNames } from "./section-names.tsx";
import { SeriesStyles, takesStyles } from "./series-styles.tsx";
import { MENU_BOX, OwnTitle } from "./title-box.tsx";
import { useWording } from "../../wording/level.tsx";
import { COMPONENTS } from "../../wording/components.ts";

/** A part of the menu, such as the title, under a small heading. */
function MenuSection({ title, children }: { title: string; children: ReactNode }): ReactNode {
  return (
    <section
      aria-label={title}
      className="flex flex-col gap-2 border-t border-line-faint pt-3 first:border-t-0 first:pt-0"
    >
      <h3 className="text-caption font-semibold tracking-wide text-fg-2 uppercase">{title}</h3>
      {children}
    </section>
  );
}

interface FormProps {
  readonly component: Component;
  /** The title the card shows, its own or the one it takes from its measures. */
  readonly shown: string;
  /** Ends set by sibling charts in the same `y_axis.scale`, if any. */
  readonly scaleEnds?: AxisEnds | undefined;
  readonly edit: SendOp;
}

function NoteForm({
  component,
  edit,
}: {
  component: Extract<Component, { type: "markdown" }>;
  edit: SendOp;
}): ReactNode {
  const { id } = component;
  return (
    <div className="flex flex-col gap-3">
      <OwnTitle
        id={id}
        title={component.title}
        without="Add a title (optional)"
        className={MENU_BOX}
        edit={edit}
      />
      <NoteText id={id} text={component.text} edit={edit} />
      <CardActions component={component} edit={edit} />
    </div>
  );
}

/** What a KPI and a custom component take that no other kind does. */
function KindForm({
  component,
  result,
  edit,
}: Pick<FormProps, "component" | "edit"> & {
  readonly result: DatasetResult | undefined;
}): ReactNode {
  if (component.type === "custom") {
    return <ComponentSettings component={component} result={result} edit={edit} />;
  }
  return component.type === "kpi" ? (
    <>
      <MenuSection title="Format">
        <KpiFormat component={component} result={result} edit={edit} />
      </MenuSection>
      <KpiOptions component={component} result={result} edit={edit} />
    </>
  ) : null;
}

interface LinesFormProps extends Pick<FormProps, "component" | "edit"> {
  readonly fields: readonly ShownField[];
  readonly result: DatasetResult | undefined;
}

/** A chart's reference lines, and the sections a scatter plot's make. */
function LinesForm({ component, fields, result, edit }: LinesFormProps): ReactNode {
  if (takesLines(component)) {
    return (
      <MenuSection title="Reference lines">
        <ReferenceLinesPart component={component} fields={fields} result={result} edit={edit} />
      </MenuSection>
    );
  }
  return scatter.is(component) ? (
    <>
      <MenuSection title="Reference lines">
        <ScatterLines component={component} result={result} edit={edit} />
      </MenuSection>
      {component.reference_lines === undefined ? null : (
        <MenuSection title="Sections">
          <SectionNames component={component} edit={edit} />
        </MenuSection>
      )}
    </>
  ) : null;
}

export function ComponentForm({ component, shown, scaleEnds, edit }: FormProps): ReactNode {
  const say = useWording(COMPONENTS);
  const { id } = component;
  const dataset = "dataset" in component ? (component.dataset ?? "") : "";
  const result = loadedValue(useDataset(dataset));
  const fields = shownFields(component, result);
  if (component.type === "markdown") {
    return <NoteForm component={component} edit={edit} />;
  }
  return (
    <div className="flex flex-col gap-4">
      <MenuSection title="Title">
        <OwnTitle
          id={id}
          title={component.title}
          without={shown}
          className={MENU_BOX}
          edit={edit}
        />
      </MenuSection>

      <KindForm component={component} result={result} edit={edit} />
      {fields.length === 0 ? null : (
        <MenuSection title={fieldsTitle(component, say)}>
          <FieldList component={component} fields={fields} result={result} edit={edit} />
        </MenuSection>
      )}
      {scatter.is(component) ? (
        <MenuSection title="Axis scales">
          <AxisScales component={component} edit={edit} />
        </MenuSection>
      ) : null}
      {takesAxes(component) ? (
        <MenuSection title={axesTitle(component)}>
          <AxisBounds component={component} fields={fields} scaleEnds={scaleEnds} edit={edit} />
        </MenuSection>
      ) : null}
      {takesStyles(component) ? (
        <MenuSection title="Series">
          <SeriesStyles component={component} result={result} edit={edit} />
        </MenuSection>
      ) : null}
      <LinesForm component={component} fields={fields} result={result} edit={edit} />
      <CardActions component={component} edit={edit} />
    </div>
  );
}
