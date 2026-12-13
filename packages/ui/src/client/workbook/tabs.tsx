import { MAX_SHEETS, SheetName, type WorkbookSheet } from "@dipper/core/browser";
import { PlusIcon } from "lucide-react";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { Value } from "typebox/value";
import { Button } from "../../vendor/shadcn/button.tsx";
import { Input } from "../../vendor/shadcn/input.tsx";
import { Label } from "../../vendor/shadcn/label.tsx";
import { ActionDialog } from "../components/action-dialog.tsx";

export type SheetTab = Pick<WorkbookSheet, "id" | "name">;
interface TabsProps {
  readonly gridId: string;
  readonly tabs: readonly SheetTab[];
  readonly active: string;
  readonly select: (id: string) => void;
  readonly add?: ((name: string) => void) | undefined;
}

function NewTab({ open, full }: { readonly open: () => void; readonly full: boolean }) {
  return (
    <Button
      type="button"
      size="icon"
      variant="ghost"
      aria-label="Add sheet"
      title="Add sheet"
      disabled={full}
      onClick={open}
      className="mx-1 size-8 shrink-0"
    >
      <PlusIcon className="size-4" aria-hidden="true" />
    </Button>
  );
}

function tabProblem(duplicate: boolean, invalid: boolean) {
  if (duplicate) {
    return "A sheet already has this name.";
  }
  if (invalid) {
    return "Use a name without brackets, slashes, colons, asterisks or question marks.";
  }
  return undefined;
}

function nextName(taken: ReadonlySet<string>): string {
  let n = taken.size + 1;
  while (taken.has(`sheet${String(n)}`)) {
    n += 1;
  }
  return `Sheet${String(n)}`;
}

function AddSheet({
  tabs,
  add,
}: {
  readonly tabs: readonly SheetTab[];
  readonly add: (name: string) => void;
}) {
  const taken = new Set(tabs.map((tab) => tab.name.toLowerCase()));
  const [name, setName] = useState<string>();
  const id = useId();
  const title = name?.trim() ?? "";
  const open = () => {
    setName(nextName(taken));
  };
  const duplicate = taken.has(title.toLowerCase());
  const valid = Value.Check(SheetName, title);
  const problem = tabProblem(duplicate, !valid && title !== "");
  return (
    <>
      <NewTab open={open} full={tabs.length >= MAX_SHEETS} />
      {name !== undefined ? (
        <ActionDialog
          title="Add a blank sheet"
          description="Use the sheet name in formulas, like =Sheet1!A1."
          disabled={duplicate || !valid}
          onClose={() => {
            setName(undefined);
          }}
          submit={{ label: "Add blank sheet", busy: "Adding…" }}
          onSubmit={async () => {
            add(title);
            return Promise.resolve();
          }}
        >
          <div className="grid gap-2">
            <Label htmlFor={id}>Sheet name</Label>
            <Input
              id={id}
              value={name}
              maxLength={31}
              onFocus={(event) => {
                event.target.select();
              }}
              onChange={(event) => {
                setName(event.target.value);
              }}
            />
            {problem === undefined ? null : (
              <span role="alert" className="text-sm text-destructive">
                {problem}
              </span>
            )}
          </div>
        </ActionDialog>
      ) : null}
    </>
  );
}

export function SheetTabs({ gridId, tabs, active, select, add }: TabsProps): ReactNode {
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => {
    list.current
      ?.querySelector('[aria-selected="true"]')
      ?.scrollIntoView({ inline: "nearest", block: "nearest" });
  }, [active]);
  return (
    <div className="flex shrink-0 items-center border-t bg-card">
      {add === undefined ? null : <AddSheet tabs={tabs} add={add} />}
      <div role="tablist" aria-label="Sheets" ref={list} className="flex overflow-x-auto">
        {tabs.map(({ id, name }, i) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={active === id}
            aria-controls={gridId}
            tabIndex={active === id ? 0 : -1}
            className="h-10 shrink-0 border-r px-4 text-sm font-medium text-fg-2 hover:bg-hover focus-visible:outline-offset-[-3px] aria-selected:bg-selected aria-selected:text-foreground aria-selected:shadow-[inset_0_-2px_0_var(--theme-info)]"
            onKeyDown={(event) => {
              if (event.key !== "ArrowRight" && event.key !== "ArrowLeft") {
                return;
              }
              event.preventDefault();
              const target =
                (i + (event.key === "ArrowRight" ? 1 : -1) + tabs.length) % tabs.length;
              const next = tabs[target];
              if (next !== undefined) {
                list.current?.querySelectorAll("button")[target]?.focus();
                select(next.id);
              }
            }}
            onClick={() => {
              select(id);
            }}
          >
            {name}
          </button>
        ))}
      </div>
    </div>
  );
}
