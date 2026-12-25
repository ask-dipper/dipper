import {
  placedComponents,
  unbucketable,
  type Component,
  type DatasetResult,
} from "@dipper/core/browser";
import { useState, type ReactNode } from "react";
import { update, type SendOp } from "../../data/app-edit.ts";
import { Choice } from "../../inputs/fields.tsx";
import { usePage } from "../../page.ts";
import { formatAxisBound, parseAxisBound } from "./numbers.ts";
import { TitleBox, MENU_BOX } from "./title-box.tsx";
import { Problem } from "../../states/problem.tsx";

type Kpi = Extract<Component, { type: "kpi" }>;
interface Props {
  component: Kpi;
  edit: SendOp;
  result: DatasetResult | undefined;
}
const ROW = "grid grid-cols-[7rem_1fr] items-center text-body";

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
      {invalid ? <Problem text="Enter a number to save the target." /> : null}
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
      <div className={ROW}>
        Compare with
        <Choice
          label="Compare with"
          value={fixed ? "fixed" : "default"}
          options={[
            { value: "default", label: "Dashboard default" },
            { value: "fixed", label: "Fixed target" },
          ]}
          onChange={(value) => {
            const next = value === "fixed";
            setAdding(next);
            if (!next && compare) {
              void edit(update(id, { compare: null }));
            }
          }}
        />
      </div>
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
interface BadgeProps {
  readonly id: string;
  readonly label: string | undefined;
  readonly edit: SendOp;
}
export function HomeBadge({ id, label, edit }: BadgeProps): ReactNode {
  return (
    <div className="grid gap-1">
      <label className={ROW}>
        Home badge
        <TitleBox
          label="Home badge"
          title={label}
          placeholder="Orders to review"
          maxLength={60}
          clearable
          className={MENU_BOX}
          onRename={async (homeBadge) => edit(update(id, { homeBadge }))}
        />
      </label>
      <p className="text-caption text-fg-2">
        Enter a label to show work waiting on Home after you publish. Use a single whole count at
        the app’s default filters. Clear the label to turn it off.
      </p>
    </div>
  );
}

function BadgeOption({ component, edit, result }: Props): ReactNode {
  const { app } = usePage();
  const { id, homeBadge, field } = component;
  if (homeBadge === undefined) {
    if (
      result?.columns.some((column) => column.name === field && column.type === "number") !== true
    ) {
      return null;
    }
    const taken = placedComponents(app).some(
      ({ component: other }) => "homeBadge" in other && other.id !== id,
    );
    if (taken) {
      return (
        <p className="text-caption text-fg-2">
          Another number already supplies this app’s Home badge.
        </p>
      );
    }
  }
  return <HomeBadge id={id} label={homeBadge} edit={edit} />;
}

export function KpiOptions({ component, edit, result }: Props): ReactNode {
  const { id, field, better } = component;

  const column = result?.columns.find((item) => item.name === field);

  const numeric = column?.type === "number";
  return (
    <section aria-label="Display" className="grid gap-3 border-t border-line-faint pt-3 text-body">
      <h3 className="text-caption font-semibold tracking-wide text-fg-2 uppercase">Display</h3>
      <DisplayToggles component={component} edit={edit} numeric={numeric} />
      {numeric ? (
        <>
          <div className={ROW}>
            Better result
            <Choice
              label="Better result"
              value={better ?? ""}
              options={[
                { value: "", label: column.better ? `Default (${column.better})` : "Default" },
                { value: "higher", label: "Higher is better" },
                { value: "lower", label: "Lower is better" },
              ]}
              onChange={(value) => void edit(update(id, { better: value || null }))}
            />
          </div>
          <Target
            component={component}
            edit={edit}
            percent={(component.format?.style ?? column.format) === "percent"}
          />
        </>
      ) : null}
      <BadgeOption component={component} result={result} edit={edit} />
    </section>
  );
}
