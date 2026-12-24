import { inputLabel } from "@dipper/core/browser";
import { useEffect, type ReactNode } from "react";
import { ArrowLeftIcon, LockIcon } from "lucide-react";
import { Button } from "../../vendor/shadcn/button.tsx";
import { useCoverage, type Mapping, type Target } from "./coverage.tsx";
import { memberLabel } from "../components/kinds/placeholder-labels.ts";
import { usePage } from "../page.ts";
import { Choice } from "./fields.tsx";

function bulk(row: Target, connect: boolean): Target {
  if (row.reason !== undefined) {
    return row;
  }
  if (!connect) {
    return { ...row, field: null, connected: false };
  }
  const field = row.field ?? (row.fields.length === 1 ? row.fields[0]?.name : undefined);
  return field !== undefined ? { ...row, field, connected: true } : row;
}
export function countOf(rows: Target[]): number {
  return new Set(rows.filter((row) => row.connected).map((row) => row.card)).size;
}
function useEscape(finish: Mapping["finish"]) {
  useEffect(() => {
    function key(event: KeyboardEvent) {
      if (event.key === "Escape" && !event.defaultPrevented) {
        event.preventDefault();
        finish(false);
      }
    }
    document.addEventListener("keydown", key);
    return () => {
      document.removeEventListener("keydown", key);
    };
  }, [finish]);
}
function Bulk({ mapping }: { mapping: Mapping }) {
  const { targets, finish, change } = mapping;
  const protectedCount = targets.filter((row) => row.reason !== undefined).length;
  return (
    <>
      <Button
        variant="ghost"
        size="sm"
        onClick={() => {
          change(targets.map((row) => bulk(row, true)));
        }}
      >
        All compatible
      </Button>
      <Button
        variant="ghost"
        size="sm"
        onClick={() => {
          change(targets.map((row) => bulk(row, false)));
        }}
      >
        None
      </Button>
      {protectedCount ? <span>{protectedCount} protected</span> : null}
      <Button
        variant="ghost"
        size="sm"
        onClick={() => {
          finish(false);
        }}
      >
        Cancel
      </Button>
    </>
  );
}
export function MappingBar({ mapping }: { mapping: Mapping }): ReactNode {
  const coverage = useCoverage();
  const { canEdit } = usePage();
  const { name, targets, editable, finish } = mapping;
  const input = coverage?.app.inputs?.[name];
  useEscape(finish);
  return (
    <div
      role="toolbar"
      aria-label="Filter cards"
      className="flex max-w-full flex-wrap items-center gap-x-3 gap-y-1 text-[13px]"
    >
      <Button
        size="sm"
        className="-ml-2 font-semibold"
        variant="ghost"
        onClick={() => {
          finish(true);
        }}
      >
        <ArrowLeftIcon />
        {input ? inputLabel(name, input) : name}
      </Button>
      <span role="status" className="text-fg-3">
        {countOf(targets)} of {coverage?.cards.length} cards
      </span>
      {editable ? (
        <Bulk mapping={mapping} />
      ) : canEdit === true ? (
        <span className="text-fg-2">Select Edit to change connections.</span>
      ) : null}
      <Button
        size="sm"
        onClick={() => {
          finish(true);
        }}
      >
        Done
      </Button>
    </div>
  );
}
function fieldTitle(row: Target) {
  if (row.field === null) {
    return row.connected ? "Connected" : "Not filtered";
  }
  return row.fields.find((f) => f.name === row.field)?.title ?? memberLabel(row.field);
}
function Source({ row, title, mapping }: { row: Target; title: string; mapping: Mapping }) {
  if (row.reason !== undefined) {
    return (
      <div className="space-y-1">
        <p className="flex items-center gap-1.5 font-medium" title={row.field ?? undefined}>
          <LockIcon aria-label="Protected" className="size-3.5 shrink-0 text-fg-3" />
          {fieldTitle(row)}
        </p>
        <p className="text-xs text-fg-2">{row.reason}</p>
      </div>
    );
  }
  if (!row.fields.length && !row.connected) {
    return <p className="text-fg-2">No compatible field on this source.</p>;
  }
  return (
    <Choice
      label={`Field for ${title} (${row.source})`}
      className="min-h-9 w-full border-line-strong"
      value={row.field ?? ""}
      placeholder={fieldTitle(row)}
      options={[
        { value: "", label: "Not filtered" },
        ...row.fields.map(({ name, title: label }) => ({
          value: name,
          label: row.fields.some((other) => other.name !== name && other.title === label)
            ? `${label} · ${name}`
            : label,
        })),
      ]}
      onChange={(value) => {
        const field = value || null;
        mapping.change(
          mapping.targets.map((t) =>
            t === row ? { ...row, field, connected: field !== null } : t,
          ),
        );
      }}
    />
  );
}
export function CardMapping({
  id,
  title,
  children,
}: {
  id: string;
  title: string;
  children: ReactNode;
}): ReactNode {
  const mapping = useCoverage()?.mapping;
  const rows = mapping?.editable === true ? mapping.targets.filter((row) => row.card === id) : [];
  const open = mapping !== undefined && rows.length > 0;
  // The boxes around the body stay, out of the layout, so the body keeps what the person did in it.
  return (
    <div
      data-no-drag={open || undefined}
      className={open ? "relative min-h-0 flex-1 [container-type:size]" : "contents"}
    >
      <div
        inert={open}
        className={
          open
            ? "absolute inset-0 flex flex-col opacity-20 [@container(height<8rem)]:invisible"
            : "contents"
        }
      >
        {children}
      </div>
      {open ? <Connections title={title} rows={rows} mapping={mapping} /> : null}
    </div>
  );
}

/** Which field connects the card's data to the filter, over its faded body. */
function Connections({
  title,
  rows,
  mapping,
}: {
  title: string;
  rows: readonly Target[];
  mapping: Mapping;
}): ReactNode {
  const connected = rows.filter((row) => row.connected);
  return (
    <div className="absolute inset-0 flex flex-col overflow-auto">
      <div className="m-auto w-full max-w-xs space-y-2 rounded-control bg-card p-2 text-[13px] wrap-anywhere">
        {connected.length > 0 && connected.length < rows.length ? (
          <p className="text-xs text-warning">
            Only via {connected.map((t) => t.source).join(", ")}
          </p>
        ) : null}
        {rows.map((row) => (
          <div key={row.source} className="space-y-1">
            {rows.length > 1 ? <p className="text-xs text-fg-3">{row.source}</p> : null}
            <Source title={title} row={row} mapping={mapping} />
          </div>
        ))}
      </div>
    </div>
  );
}
