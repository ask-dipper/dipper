import { unbucketable, type Component, type DatasetResult } from "@dipper/core/browser";
import { useState, type ReactNode } from "react";
import { update, type SendOp } from "../../data/app-edit.ts";
import { usePage } from "../../page.ts";
import { formatAxisBound, parseAxisBound } from "./numbers.ts";
import { MENU_BOX } from "./title-box.tsx";

type Kpi = Extract<Component, { type: "kpi" }>;
interface Props {
  component: Kpi;
  edit: SendOp;
  result: DatasetResult | undefined;
}
const ROW = "grid grid-cols-[7rem_1fr] items-center text-sm";

interface TargetProps {
  component: Kpi;
  edit: SendOp;
  percent: boolean;
}
function TargetValue({ component, edit, percent }: TargetProps): ReactNode {
  const { id, compare } = component;
  const target = compare?.value;
  const [invalid, setInvalid] = useState(false);
  return (
    <>
      <label className={ROW}>
        {percent ? "Target (%)" : "Target"}
        <input
          key={formatAxisBound(target, percent)}
          className={MENU_BOX}
          inputMode="decimal"
          defaultValue={formatAxisBound(target, percent)}
          aria-invalid={invalid}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.currentTarget.blur();
            } else if (e.key === "Escape") {
              e.currentTarget.value = formatAxisBound(target, percent);
            }
          }}
          onBlur={(e) => {
            const value = parseAxisBound(e.currentTarget.value, percent);
            setInvalid(value === undefined);
            if (value !== undefined && value !== target) {
              void edit(update(id, { compare: { label: compare?.label ?? "target", value } }));
            }
          }}
        />
      </label>
      {invalid ? (
        <p role="alert" className="text-xs text-destructive">
          Enter a number to save the target.
        </p>
      ) : null}
    </>
  );
}
function Target({ component, edit, percent }: TargetProps): ReactNode {
  const { id, compare } = component;
  const target = compare?.value;
  const [adding, setAdding] = useState(false);

  // Don't replace a comparison calculated from another field or dataset with a constant.
  if (compare && target === undefined) {
    return null;
  }
  if (adding && target !== undefined) {
    setAdding(false);
  }
  const fixed = target !== undefined || adding;
  return (
    <>
      <label className={ROW}>
        Compare with
        <select
          className={MENU_BOX}
          value={fixed ? "fixed" : "default"}
          onChange={(e) => {
            const next = e.target.value === "fixed";
            setAdding(next);

            if (!next && compare) {
              void edit(update(id, { compare: null }));
            }
          }}
        >
          <option value="default">Dashboard default</option>
          <option value="fixed">Fixed target</option>
        </select>
      </label>
      {fixed ? <TargetValue component={component} percent={percent} edit={edit} /> : null}
    </>
  );
}

function DisplayToggles({
  component,
  edit,
  numeric,
}: {
  component: Kpi;
  edit: SendOp;
  numeric: boolean;
}): ReactNode {
  const { dataset, id, sparkline, dates } = component;
  const data = usePage().app.datasets?.[dataset];
  const canSplit = data !== undefined && unbucketable(dataset, data) === undefined;
  return (
    <div className="flex gap-5">
      {numeric && canSplit && typeof sparkline !== "string" ? (
        <label className="flex items-center gap-2">
          <input
            type="checkbox"
            checked={sparkline ?? false}
            onChange={(e) => void edit(update(id, { sparkline: e.target.checked ? true : null }))}
          />
          Show sparkline
        </label>
      ) : null}
      <label className="flex items-center gap-2">
        <input
          type="checkbox"
          checked={dates ?? false}
          onChange={(e) => void edit(update(id, { dates: e.target.checked ? true : null }))}
        />
        Show dates
      </label>
    </div>
  );
}
export function KpiOptions({ component, edit, result }: Props): ReactNode {
  const { id, field, better } = component;

  const column = result?.columns.find((item) => item.name === field);

  const numeric = column?.type === "number";
  return (
    <section aria-label="Display" className="grid gap-3 border-t border-line-faint pt-3 text-sm">
      <h3 className="text-xs font-semibold tracking-wide text-fg-2 uppercase">Display</h3>
      <DisplayToggles component={component} edit={edit} numeric={numeric} />
      {numeric ? (
        <>
          <label className={ROW}>
            Better result
            <select
              className={MENU_BOX}
              value={better ?? ""}
              onChange={(e) => void edit(update(id, { better: e.target.value || null }))}
            >
              <option value="">{column.better ? `Default (${column.better})` : "Default"}</option>
              <option value="higher">Higher is better</option>
              <option value="lower">Lower is better</option>
            </select>
          </label>
          <Target
            component={component}
            edit={edit}
            percent={(component.format?.style ?? column.format) === "percent"}
          />
        </>
      ) : null}
    </section>
  );
}
