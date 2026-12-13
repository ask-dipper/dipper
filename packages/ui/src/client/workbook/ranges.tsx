import { rectangle, type OutputInfo, type NamedRange, type WorkbookOp } from "@dipper/core/browser";
import { ChevronDownIcon, LockKeyholeIcon, PencilIcon, ScanIcon } from "lucide-react";
import { useId, useState, type ReactNode } from "react";
import { Button } from "../../vendor/shadcn/button.tsx";
import { Checkbox } from "../../vendor/shadcn/checkbox.tsx";
import { Input } from "../../vendor/shadcn/input.tsx";
import { Label } from "../../vendor/shadcn/label.tsx";
import { Popover, PopoverContent, PopoverTrigger } from "../../vendor/shadcn/popover.tsx";
import { ActionDialog } from "../components/action-dialog.tsx";
import { Choice } from "../inputs/fields.tsx";
import { Consumers } from "./review.tsx";
import type { Focus, Editor } from "./editor.ts";
import type { SheetTab } from "./tabs.tsx";

interface RangeProps {
  readonly selection: Focus | undefined;
  readonly tabs: SheetTab[];
  readonly outputs: OutputInfo[];
  readonly editor: Editor | undefined;
  readonly change: ((op: WorkbookOp) => Promise<void>) | undefined;
}

function contains(item: NamedRange, selection: Focus | undefined) {
  if (!selection || item.sheetId !== selection.sheetId) {
    return false;
  }
  const outer = rectangle(item.range);
  const here = rectangle(selection.range);
  if (!outer || !here) {
    return false;
  }
  return (
    here.start.row >= outer.start.row &&
    here.end.row <= outer.end.row &&
    here.start.column >= outer.start.column &&
    here.end.column <= outer.end.column
  );
}

function location(item: NamedRange, tabs: SheetTab[]) {
  return `${tabs.find((s) => s.id === item.sheetId)?.name ?? item.sheetId}!${item.range}`;
}

interface Fields {
  readonly area: NamedRange;
  readonly update: (next: NamedRange) => void;
  readonly tabs: SheetTab[];
}

function Protect({ area, update }: Pick<Fields, "area" | "update">) {
  const id = useId();
  return (
    <div className="flex items-start gap-3 rounded-control border p-3">
      <Checkbox
        id={`${id}-protect`}
        checked={area.protected}
        onCheckedChange={(v) => {
          update({ ...area, protected: v === true });
        }}
      />
      <div className="space-y-1">
        <Label htmlFor={`${id}-protect`}>Protect this range</Label>
        <p className="text-xs leading-relaxed text-fg-2">
          Review changes to these cells and the inputs they depend on. Formatting saves immediately.
        </p>
      </div>
    </div>
  );
}

function RangeFields({ area, update, tabs }: Fields) {
  const id = useId();
  return (
    <>
      <div className="grid gap-2">
        <Label htmlFor={id}>Range name</Label>
        <Input
          id={id}
          value={area.name}
          placeholder="quarter_revenue"
          maxLength={64}
          onChange={(e) => {
            update({ ...area, name: e.target.value });
          }}
        />
        <p className="text-xs text-fg-2">
          Use letters, numbers and underscores. Start with a letter or underscore.
        </p>
      </div>
      <div className="grid grid-cols-2 gap-3">
        <div className="grid min-w-0 gap-2">
          <Label htmlFor={`${id}-sheet`}>Sheet</Label>
          <Choice
            label="Sheet"
            id={`${id}-sheet`}
            className="min-h-9 w-full rounded-control"
            value={area.sheetId}
            options={tabs.map((sheet) => ({ value: sheet.id, label: sheet.name }))}
            onChange={(sheetId) => {
              update({ ...area, sheetId });
            }}
          />
        </div>
        <Label className="grid gap-2">
          Cells
          <Input
            value={area.range}
            onChange={(e) => {
              update({ ...area, range: e.target.value.toUpperCase() });
            }}
          />
        </Label>
      </div>
      <Protect area={area} update={update} />
    </>
  );
}

function editTitle(removing: boolean, fresh: boolean) {
  if (removing) {
    return "Remove range name?";
  }
  return fresh ? "Name selected cells" : "Edit named range";
}

function RangeEdit({
  initial,
  tabs,
  change,
  close,
}: {
  readonly initial: NamedRange;
  readonly tabs: SheetTab[];
  readonly change: (op: WorkbookOp) => Promise<void>;
  readonly close: () => void;
}) {
  const [area, update] = useState(initial);
  const [removing, remove] = useState(false);
  const fresh = initial.name === "";
  const title = editTitle(removing, fresh);
  const valid = /^[a-z_][a-z0-9_]*$/i.test(area.name) && area.range.length > 0;
  async function save() {
    const op: WorkbookOp = removing
      ? { op: "removeRange", sheetId: initial.sheetId, id: initial.id }
      : { ...area, op: "defineRange" };
    await change(op);
  }
  return (
    <ActionDialog
      title={title}
      onClose={close}
      onSubmit={save}
      destructive={removing}
      disabled={!removing && !valid}
      description={
        removing
          ? `This removes ${initial.name} and keeps its cells. A name in use can’t be removed.`
          : "Use this name in formulas or link it from another spreadsheet."
      }
      submit={{ label: removing ? "Remove name" : "Save range", busy: "Saving…" }}
    >
      {removing ? null : <RangeFields area={area} update={update} tabs={tabs} />}
      {!fresh && !removing ? (
        <Button
          type="button"
          variant="ghost"
          className="self-start text-destructive"
          onClick={() => {
            remove(true);
          }}
        >
          Remove name…
        </Button>
      ) : null}
    </ActionDialog>
  );
}

function Item({
  output,
  label,
  select,
  edit,
}: {
  readonly output: OutputInfo;
  readonly label: string;
  readonly select: () => void;
  readonly edit: (() => void) | undefined;
}) {
  return (
    <div className="space-y-1 border-b py-3 first:pt-1">
      <div className="flex items-center gap-1">
        <button
          type="button"
          onClick={select}
          className="min-w-0 flex-1 text-left text-sm hover:underline"
        >
          <span className="flex items-center gap-1.5 font-medium">
            {output.protected ? (
              <LockKeyholeIcon aria-label="Protected" className="size-3.5 shrink-0" />
            ) : null}
            <span className="truncate">{output.name}</span>
          </span>
          <span className="text-xs text-fg-2">{label}</span>
        </button>
        {edit ? (
          <Button size="icon" variant="ghost" aria-label={`Edit ${output.name}`} onClick={edit}>
            <PencilIcon aria-hidden="true" className="size-3.5" />
          </Button>
        ) : null}
      </div>
      <Consumers output={output} />
    </div>
  );
}

function toName(selection: Focus | undefined, start: (item: NamedRange) => void) {
  function create() {
    if (selection) {
      start({
        id: `range-${crypto.randomUUID()}`,
        name: "",
        protected: false,
        sheetId: selection.sheetId,
        range: selection.range,
      });
    }
  }
  return create;
}
function RangeTrigger({ selected }: { readonly selected: OutputInfo | undefined }) {
  return (
    <PopoverTrigger asChild>
      <Button
        size="sm"
        variant="ghost"
        aria-label="Named ranges"
        title={selected?.name ?? "Named ranges"}
        className="min-w-0 gap-1.5"
      >
        {selected?.protected === true ? (
          <LockKeyholeIcon aria-label="Protected" className="size-3.5" />
        ) : (
          <ScanIcon aria-hidden="true" className="size-4" />
        )}
        <span className="hidden max-w-40 truncate sm:block">{selected?.name ?? "Ranges"}</span>
        <ChevronDownIcon aria-hidden="true" className="size-3.5" />
      </Button>
    </PopoverTrigger>
  );
}

function OutputList({
  outputs,
  tabs,
  editor,
  change,
  start,
  setOpen,
}: Omit<RangeProps, "selection"> & {
  readonly start: (item: NamedRange) => void;
  readonly setOpen: (value: boolean) => void;
}) {
  return (
    <>
      {" "}
      {outputs.map((output) => (
        <Item
          key={output.id}
          output={output}
          label={location(output, tabs)}
          select={() => {
            editor?.select(output.sheetId, output.range);
            setOpen(false);
          }}
          edit={
            change
              ? () => {
                  start(output);
                }
              : undefined
          }
        />
      ))}
    </>
  );
}

export function Ranges({ selection, tabs, outputs, editor, change }: RangeProps): ReactNode {
  const [active, setActive] = useState<NamedRange>();
  const [open, setOpen] = useState(false);
  const selected = outputs.find((o) => contains(o, selection));
  if (!outputs.length && !change) {
    return null;
  }
  function start(item: NamedRange) {
    const { id, name, sheetId, range, protected: protect } = item;
    setActive({ id, name, sheetId, range, protected: protect });
    setOpen(false);
  }
  return (
    <>
      <Popover open={open} onOpenChange={setOpen}>
        <RangeTrigger selected={selected} />
        <PopoverContent align="end" className="w-80">
          <h2 className="mb-2 text-sm font-semibold">Named ranges</h2>
          <div className="max-h-[45dvh] overflow-auto">
            <OutputList {...{ outputs, tabs, editor, change, start, setOpen }} />
          </div>
          {change ? (
            <Button
              size="sm"
              className="mt-3 w-full"
              variant="outline"
              disabled={!selection}
              onClick={toName(selection, start)}
            >
              Name selected cells
            </Button>
          ) : null}
        </PopoverContent>
      </Popover>
      {active && change ? (
        <RangeEdit
          initial={active}
          change={change}
          tabs={tabs}
          close={() => {
            setActive(undefined);
          }}
        />
      ) : null}
    </>
  );
}
