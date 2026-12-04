// One column's or measure's settings, as its row in the Edit menu opens them
// (concept/apps.md#hand-edits): its name, and as it takes them, its format, whether its text wraps,
// and its width. Each change is the component.update op the agent sends.
import {
  table as tableKind,
  type Component,
  type DatasetResult,
  type Formats,
  type NumberFormat,
} from "@dipper/core/browser";
import { useId, type ReactNode } from "react";
import { Checkbox } from "../../../vendor/shadcn/checkbox.tsx";
import { cn } from "../../../vendor/shadcn/utils.ts";
import { clampWidth, withCellPart } from "../table-widths.ts";
import { update, type SendOp } from "../../layout/edit/context.ts";
import { withField } from "../../data/field-map.ts";
import { fieldLabel, sampleOf, type ShownField } from "./fields.ts";
import { FormatField } from "./format-field.tsx";
import { ownFormat, takesOf, wholeFormat } from "./field-summary.ts";
import { MENU_BOX, TitleBox } from "./title-box.tsx";
import { useTyped } from "./typed.ts";

type TableComponent = Extract<Component, { type: "table" }>;

export interface FieldDetailProps {
  readonly component: Component;
  readonly field: ShownField;
  /** The name the component shows the field by. */
  readonly shown: string;
  readonly result: DatasetResult | undefined;
  readonly edit: SendOp;
}

/** A small heading over one setting. */
function Setting({ label, children }: { label: string; children: ReactNode }): ReactNode {
  return (
    <div className="flex flex-col gap-1">
      <span className="text-xs text-fg-2">{label}</span>
      {children}
    </div>
  );
}

export function FieldDetail(props: FieldDetailProps): ReactNode {
  const { component, field } = props;
  const takes = takesOf(component, field);
  const table = tableKind.is(component) ? component : undefined;
  return (
    <div className="flex flex-col gap-3 pt-1 pr-1 pb-2 pl-8">
      <FieldName {...props} />
      {takes.format ? <FieldFormat {...props} /> : null}
      {takes.wrap && table !== undefined ? <FieldWrap {...props} table={table} /> : null}
      {takes.width && table !== undefined ? <FieldWidth {...props} table={table} /> : null}
    </div>
  );
}

/** The field's name, over the model's, which shows in the empty box. */
function FieldName({ component, field, edit }: FieldDetailProps): ReactNode {
  const own = fieldLabel(field);
  const labels = "labels" in component ? component.labels : undefined;
  return (
    <label className="flex flex-col gap-1">
      <span className="text-xs text-fg-2">
        Name <span className="font-mono text-[11px] text-fg-3">· {field.name}</span>
      </span>
      <TitleBox
        title={labels?.[field.name]}
        clearable
        placeholder={own}
        label={`Name for ${own}`}
        className={MENU_BOX}
        onRename={async (label) =>
          edit(update(component.id, { labels: withField(labels, field.name, label ?? undefined) }))
        }
      />
    </label>
  );
}

function FieldFormat({ component, field, shown, result, edit }: FieldDetailProps): ReactNode {
  const { name, column } = field;
  const formats: Formats["formats"] = "formats" in component ? component.formats : undefined;
  return (
    <FormatField
      label={shown}
      caption="Format"
      column={column}
      own={ownFormat(component, name)}
      inherited={wholeFormat(component)}
      sample={sampleOf(result, name)}
      onChange={(format: NumberFormat | undefined) =>
        void edit(update(component.id, { formats: withField(formats, name, format) }))
      }
    />
  );
}

type TableDetailProps = FieldDetailProps & { readonly table: TableComponent };

/** Wrapping is on unless the column sets `wrap: false`, which turning it off does. */
function FieldWrap({ table, field, edit }: TableDetailProps): ReactNode {
  const id = useId();
  const { name } = field;
  return (
    <div className="flex items-start gap-2.5">
      <Checkbox
        id={id}
        className="mt-0.5"
        checked={table.cells?.[name]?.wrap !== false}
        onCheckedChange={(checked) => {
          const cells = withCellPart(
            table.cells,
            name,
            "wrap",
            checked === true ? undefined : false,
          );
          void edit(update(table.id, { cells }));
        }}
      />
      <label htmlFor={id} className="flex flex-col text-sm">
        Wrap long text
        <span className="text-xs text-fg-2">
          Off keeps each value on one line and cuts it with “…”.
        </span>
      </label>
    </div>
  );
}

/** The width typed, as `cells` takes it: none for an empty box, else whole pixels in range. */
function widthOf(typed: string): number | undefined {
  const value = Number(typed.trim());
  return typed.trim() === "" || !Number.isFinite(value) ? undefined : clampWidth(value);
}

/** The column's own width in pixels. Empty, it fits its values. */
function FieldWidth({ table, field, shown, edit }: TableDetailProps): ReactNode {
  const { typed, type, putBack, leave } = useTyped();
  const { name } = field;
  const width = table.cells?.[name]?.width;
  return (
    <Setting label="Width">
      <div className="flex items-center gap-2">
        <input
          data-no-drag
          inputMode="numeric"
          aria-label={`Width of ${shown} in pixels`}
          className={cn(MENU_BOX, "w-20")}
          placeholder="Fit"
          value={typed ?? (width === undefined ? "" : String(width))}
          onChange={(event) => {
            type(event.target.value);
          }}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.currentTarget.blur();
            } else if (event.key === "Escape") {
              putBack();
            }
          }}
          onBlur={() => {
            leave((text): Promise<void> | undefined => {
              const next = widthOf(text);
              return next === width
                ? undefined
                : edit(update(table.id, { cells: withCellPart(table.cells, name, "width", next) }));
            });
          }}
        />
        <span className="text-xs text-fg-2">px, or empty to fit the values</span>
      </div>
    </Setting>
  );
}
