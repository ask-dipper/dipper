// Range settings and the two inspector tabs for the Storybook workbook.
import {
  ArrowRight,
  Database,
  FunctionSquare,
  Link2,
  LockKeyhole,
  Pencil,
  ShieldAlert,
  Trash2,
  Unlock,
  X,
} from "lucide-react";
import { useState, type ReactNode } from "react";
import { Button } from "../../../vendor/shadcn/button.tsx";
import { Input } from "../../../vendor/shadcn/input.tsx";
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogDescription,
} from "../../../vendor/shadcn/dialog.tsx";
import { cn } from "../../../vendor/shadcn/utils.ts";
import type { Cell } from "./plan.ts";
import { bounds, cells, kind, protection, type Area, type SheetState } from "./ranges.ts";

export interface RangeContext {
  sheet: SheetState;
  values: Map<string, Cell>;
  selected: string[];
  current: Area | undefined;
  pick: (ref: string) => void;
  save: (next: SheetState) => void;
}
export function tone(type: string): string {
  if (type === "Connected") {
    return "text-info";
  }
  if (type === "Calculated") {
    return "text-(--theme-accent-grape-strong)";
  }
  return "text-good";
}
export function RangeLabel({ type, range }: { type: string; range: Area }): ReactNode {
  const Icon = type === "Connected" ? Database : type === "Calculated" ? FunctionSquare : Pencil;
  return (
    <span
      className={cn("inline-flex min-w-0 items-center gap-1 text-xs font-semibold", tone(type))}
    >
      <Icon className="size-3 shrink-0" />
      <span className="truncate">{range.name}</span>
      {range.locked && <LockKeyhole className="size-3 shrink-0" aria-label="Locked" />}
      {range.published && <Link2 className="size-3 shrink-0" aria-label="Published" />}
    </span>
  );
}
function problem(ranges: Area[], draft: Area, old: Area | undefined, removing: boolean) {
  if (old && old.users.length > 0 && (removing || draft.ref !== old.ref || !draft.published)) {
    return "In use";
  }
  if (removing) {
    return "";
  }
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/u.test(draft.name) || /^[a-z]+\d+$/iu.test(draft.name)) {
    return "Start with a letter or underscore. Avoid spaces and cell addresses.";
  }
  if (ranges.some((a) => a.id !== old?.id && a.name.toLowerCase() === draft.name.toLowerCase())) {
    return "Choose a unique name.";
  }
  if (!/^[A-P](?:[1-9]|[1-3]\d|40)(?::[A-P](?:[1-9]|[1-3]\d|40))?$/u.test(draft.ref)) {
    return "Choose cells within A1 to P40, for example B15:D15.";
  }
  const ids = cells(draft.ref);
  const other = ranges.find((a) => a.id !== old?.id && cells(a.ref).some((id) => ids.includes(id)));
  return other ? `This overlaps ${other.name}. Choose another range.` : "";
}
export function EditRange({ ctx, close }: { ctx: RangeContext; close: () => void }): ReactNode {
  const { sheet, values, current, selected, save, pick } = ctx;
  const [draft, set] = useState<Area>(
    current ?? {
      name: "",
      ref: bounds(selected),
      published: false,
      locked: false,
      users: [],
      id: "",
    },
  );
  const [removing, remove] = useState(false);
  const message = problem(sheet.ranges, draft, current, removing);
  const permanent = protection(draft, values);
  const inUse = message === "In use";
  function apply() {
    const next = {
      ...draft,
      ref: bounds(cells(draft.ref)),
      id: current?.id ?? crypto.randomUUID(),
      locked: Boolean(permanent) || draft.locked,
    };
    const updated = sheet.ranges.flatMap((r) =>
      r.id === current?.id ? (removing ? [] : [next]) : [r],
    );
    save({ ...sheet, ranges: current ? updated : [...updated, next] });
    pick(removing ? (current?.ref ?? draft.ref) : next.ref);
    close();
  }
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) {
          close();
        }
      }}
    >
      <DialogContent className="bg-card">
        <DialogTitle>{current ? "Edit named range" : "Define named range"}</DialogTitle>
        <DialogDescription>
          {current
            ? "Renaming keeps existing links intact."
            : "Give these cells a name to reference them in this model."}
        </DialogDescription>
        <label className="grid gap-1.5 text-sm font-medium">
          Name
          <Input
            value={draft.name}
            placeholder="return_rate"
            onChange={(e) => {
              set({ ...draft, name: e.target.value });
            }}
          />
        </label>
        <label className="grid gap-1.5 text-sm font-medium">
          Cells
          <Input
            value={draft.ref}
            onChange={(e) => {
              remove(false);
              set({ ...draft, ref: e.target.value.toUpperCase() });
            }}
          />
        </label>
        <label className="flex items-start gap-3 text-sm">
          <input
            className="mt-1 accent-water-deep"
            type="checkbox"
            checked={Boolean(permanent) || draft.locked}
            disabled={Boolean(permanent)}
            onChange={(e) => {
              set({ ...draft, locked: e.target.checked });
            }}
          />
          <span>
            Lock contents
            <span className="mt-1 block text-xs text-fg-2">
              {permanent ?? "Prevent edits, pastes and clears in the sheet and app."}
            </span>
          </span>
        </label>
        <label className="flex items-center gap-3 text-sm">
          <input
            className="accent-water-deep"
            type="checkbox"
            checked={draft.published}
            onChange={(e) => {
              remove(false);
              set({ ...draft, published: e.target.checked });
            }}
          />
          Available to other apps and models
        </label>
        {inUse && (
          <div className="rounded-control bg-warning-bg p-4 text-sm text-warning" role="alert">
            <strong className="flex items-center gap-2">
              <ShieldAlert size={16} />
              This range is in use
            </strong>
            <p className="mt-1">
              Keep {current?.ref} published until you reconnect or remove these references.
            </p>
            <ul className="mt-2 list-inside list-disc">
              {draft.users.map((u) => (
                <li key={u}>{u}</li>
              ))}
            </ul>
            <button
              className="mt-3 font-semibold underline"
              type="button"
              onClick={() => {
                remove(false);
                if (current) {
                  set(current);
                }
              }}
            >
              Keep original range
            </button>
          </div>
        )}
        {removing && !inUse && (
          <p role="alert" className="text-sm">
            Remove the name and its protection? The cells and their contents will stay.
          </p>
        )}
        {!inUse && !removing && message && draft.name && (
          <p role="alert" className="text-sm text-bad">
            {message}
          </p>
        )}
        <div className="mt-1 flex justify-end gap-2">
          {current && !removing && (
            <Button
              type="button"
              className="mr-auto text-bad"
              variant="ghost"
              onClick={() => {
                remove(true);
              }}
            >
              <Trash2 />
              Remove range
            </Button>
          )}
          <Button type="button" variant="ghost" onClick={close}>
            Cancel
          </Button>
          <Button type="button" disabled={Boolean(message)} onClick={apply}>
            {removing ? "Remove name" : "Save range"}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
function Directory({ ctx, jump }: { ctx: RangeContext; jump: (a: Area) => void }) {
  return (
    <div>
      {["Connected", "Input", "Calculated"].map((type) => {
        const group = ctx.sheet.ranges.filter((r) => kind(r, ctx.values, ctx.sheet) === type);
        return (
          group.length > 0 && (
            <div key={type} className="mb-5">
              <h3 className="mb-1 px-2 text-xs font-medium text-fg-3">{type}</h3>
              {group.map((r) => (
                <button
                  key={r.id}
                  type="button"
                  className="flex w-full items-center justify-between gap-1 rounded-chip px-2 py-2.5 text-sm hover:bg-hover aria-pressed:bg-selected"
                  aria-pressed={ctx.current?.id === r.id}
                  onClick={() => {
                    jump(r);
                  }}
                >
                  <RangeLabel range={r} type={type} />
                  <span className="shrink-0 text-xs text-fg-2">{r.ref}</span>
                </button>
              ))}
            </div>
          )
        );
      })}
    </div>
  );
}
function Links({ title, ids, ctx }: { title: string; ids: string[]; ctx: RangeContext }) {
  if (!ids.length) {
    return null;
  }
  return (
    <div className="mt-4 border-t pt-3">
      <h3 className="mb-1 text-xs font-semibold text-fg-3">{title}</h3>
      {ids.map((id) => (
        <button
          className="flex w-full items-center gap-2 py-1.5 text-left text-chart-body hover:text-info"
          type="button"
          key={id}
          onClick={() => {
            ctx.pick(id);
          }}
        >
          <span className="w-6 font-medium text-info">{id}</span>
          <span className="mr-auto">
            {ctx.values.get(id)?.name ?? ctx.sheet.notes[id] ?? "Blank"}
          </span>
          <ArrowRight size={13} />
        </button>
      ))}
    </div>
  );
}
interface InspectorProps {
  ask: boolean;
  toggleAsk: (() => void) | undefined;
  ctx: RangeContext;
  directory: boolean;
  setDirectory: (value: boolean) => void;
  close: () => void;
  edit: () => void;
  text: string;
  formula: string;
}
export function Inspector({
  ask,
  toggleAsk,
  ctx,
  directory,
  setDirectory,
  close,
  edit,
  text,
  formula,
}: InspectorProps): ReactNode {
  const { current, values, sheet, selected } = ctx;
  const id = selected[0] ?? "";
  const cell = values.get(id);
  const inputs =
    cell?.refs ??
    (formula.startsWith("=") ? [...new Set(formula.toUpperCase().match(/[A-P]\d+/gu) ?? [])] : []);
  const used = [
    ...[...values].filter(([, item]) => item.refs.includes(id)).map(([key]) => key),
    ...Object.entries(sheet.notes)
      .filter(
        ([, raw]) =>
          raw.startsWith("=") &&
          raw
            .toUpperCase()
            .match(/[A-P]\d+/gu)
            ?.includes(id) === true,
      )
      .map(([key]) => key),
  ];
  const fixed = current && protection(current, values);
  return (
    <aside aria-label="Inspector" className="min-w-0 overflow-auto border-l bg-card">
      <div className="sticky top-0 z-10 flex items-center gap-4 border-b bg-card px-4 text-sm font-semibold">
        {["Cell", "Named ranges"].map((label, i) => (
          <button
            type="button"
            key={label}
            className="h-10 border-b-2 border-transparent text-fg-3 aria-pressed:border-water-deep aria-pressed:text-foreground"
            aria-pressed={!ask && directory === (i === 1)}
            onClick={() => {
              if (ask) {
                toggleAsk?.();
              }
              setDirectory(i === 1);
            }}
          >
            {label}
          </button>
        ))}
        {toggleAsk && (
          <button
            type="button"
            className="h-10 border-b-2 border-transparent text-fg-3 aria-pressed:border-water-deep aria-pressed:text-foreground"
            aria-pressed={ask}
            onClick={toggleAsk}
          >
            Ask
          </button>
        )}
        <Button
          className="ml-auto"
          size="icon-sm"
          variant="ghost"
          aria-label="Close inspector"
          onClick={close}
        >
          <X />
        </Button>
      </div>
      {ask ? (
        <AskSelection
          key={bounds(selected)}
          ctx={ctx}
          formula={formula}
          text={text}
          inputs={inputs}
          used={used}
        />
      ) : directory ? (
        <div className="p-3">
          <Directory
            ctx={ctx}
            jump={(a) => {
              ctx.pick(a.ref);
              setDirectory(false);
            }}
          />
          <p className="px-2 text-xs leading-5 text-fg-3">
            Select a name to inspect its cells, locks and app connections.
          </p>
        </div>
      ) : (
        <div className="p-5 text-sm">
          <div className="flex items-center justify-between text-xs text-fg-2">
            <span>{cell?.kind ?? (formula.startsWith("=") ? "Calculated" : "Sheet cell")}</span>
            <span>{bounds(selected)}</span>
          </div>
          <h2 className="mt-4 font-medium text-fg-2">{cell?.name ?? "Selection"}</h2>
          <div className="mt-1 text-xl font-semibold wrap-anywhere">{text || "Empty cell"}</div>
          <p className="mt-2 text-chart-body text-fg-2">
            {cell?.detail ??
              "Double-click a cell or use the formula bar to enter text, a number or a simple calculation."}
          </p>
          {formula.startsWith("=") && (
            <code className="mt-2 block text-xs wrap-anywhere">{formula}</code>
          )}
          <div className="mt-4 border-t pt-4">
            {current ? (
              <>
                <div className="flex justify-between gap-2">
                  <RangeLabel type={kind(current, values, sheet)} range={current} />
                  <span className="text-xs text-fg-2">{current.ref}</span>
                </div>
                <div className="mt-3 flex items-center gap-2 text-chart-body">
                  {current.locked ? <LockKeyhole size={14} /> : <Unlock size={14} />}
                  {current.locked ? "Contents locked" : "Contents editable"}
                </div>
                <p className="mt-1 text-xs leading-5 text-fg-2">{fixed}</p>
                <div className="mt-3 flex items-center gap-2 text-chart-body">
                  <Link2 size={14} />
                  {current.published ? "Published" : "Only in this workbook"}
                </div>
                {current.users.length > 0 && (
                  <div className="mt-2 text-xs leading-5 text-fg-2">
                    Used by {current.users.join(" and ")}. Its address is protected.
                  </div>
                )}
                <Button className="mt-3 w-full" variant="secondary" size="sm" onClick={edit}>
                  Edit range
                </Button>
              </>
            ) : (
              <Button variant="secondary" className="w-full" onClick={edit}>
                Define range
              </Button>
            )}
          </div>
          <Links ctx={ctx} title="Calculated from" ids={inputs} />
          <Links ctx={ctx} title="Used in" ids={used} />
        </div>
      )}
    </aside>
  );
}

// A guided Ask mock. Responses come from the selected cells, with no model calls.
function AskSelection({
  ctx,
  formula,
  text,
  inputs,
  used,
}: Pick<InspectorProps, "ctx" | "formula" | "text"> & { inputs: string[]; used: string[] }) {
  const [answer, setAnswer] = useState<"why" | "where">();
  const { selected, current, values } = ctx;
  const id = selected[0] ?? "";
  const cell = values.get(id);
  const apps = current?.users ?? [];
  return (
    <div className="p-4 text-sm">
      <p className="mb-4 text-xs text-fg-3">Ask Dipper · Sample answers</p>
      <div className="rounded-control border p-3">
        <p className="text-xs text-fg-2">
          {bounds(selected)} {current?.name}
        </p>
        <div className="mt-1 font-semibold wrap-anywhere">
          {cell?.name ?? "Selection"} ·{" "}
          {selected.length > 1 ? `${String(selected.length)} cells` : text || "Empty"}
        </div>
      </div>
      <div className="my-4 flex flex-wrap gap-2">
        <Button
          size="sm"
          variant={answer === "why" ? "secondary" : "outline"}
          onClick={() => {
            setAnswer("why");
          }}
        >
          Explain {id}
        </Button>
        <Button
          size="sm"
          variant={answer === "where" ? "secondary" : "outline"}
          onClick={() => {
            setAnswer("where");
          }}
        >
          What uses this?
        </Button>
      </div>
      {answer === "why" && (
        <div className="text-fg-2">
          <p>
            {id} {text ? `shows ${text}` : "is empty"}.{" "}
            {cell?.detail ??
              (formula.startsWith("=")
                ? "This is a scratch calculation."
                : "You can use this space for notes or assumptions.")}
          </p>
          {formula.startsWith("=") && (
            <code className="mt-2 block text-xs wrap-anywhere">{formula}</code>
          )}
          <Links ctx={ctx} title="Inputs" ids={inputs} />
        </div>
      )}
      {answer === "where" && (
        <div className="text-fg-2">
          <p>
            {apps.length
              ? `${apps.join(" and ")} ${apps.length === 1 ? "uses" : "use"} ${current?.name ?? id}. Its address is protected while linked.`
              : "No app is linked to this selection."}
          </p>
          <Links ctx={ctx} title={`Cells that read ${id}`} ids={used} />
        </div>
      )}
    </div>
  );
}
