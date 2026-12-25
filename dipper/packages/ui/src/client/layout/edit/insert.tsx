import { smallestSize, type Component } from "@dipper/core/browser";
import { FileText, Heading, Plus, TextQuote, type LucideIcon } from "lucide-react";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { Button } from "../../../vendor/shadcn/button.tsx";
import { Popover, PopoverContent, PopoverTrigger } from "../../../vendor/shadcn/popover.tsx";
import { SummaryForm } from "../../components/edit/summary-form.tsx";
import type { SendOp } from "../../data/app-edit.ts";

/** Only insert across an unbroken gutter. Narrow layouts use the same breaks in reading order. */
export function InsertRows({
  components,
  edit,
}: {
  components: readonly Component[];
  edit: SendOp;
}): ReactNode {
  const ends = components.flatMap(({ at }) => (at ? [at.y + at.h] : []));
  const rows = new Set([0, ...ends]);
  return [...rows].map((y) => {
    if (components.some(({ at }) => at !== undefined && at.y < y && at.y + at.h > y)) {
      return null;
    }
    const index = ends.filter((end) => end <= y).length;
    const style: Record<`--${string}`, string> = {
      "--stack": String(index + 1),
      "--wide": String(y + 1),
    };
    return (
      <div
        key={y}
        className="absolute inset-x-0 -top-2 z-20 row-start-(--stack) @3xl:row-start-(--wide)"
        style={style}
      >
        <Insert y={y} edit={edit} />
      </div>
    );
  });
}

async function insert(edit: SendOp, y: number, type: "markdown" | "section"): Promise<void> {
  const id = `${type}_${crypto.randomUUID().replaceAll("-", "")}`;
  const component: Component =
    type === "markdown" ? { id, type, text: "" } : { id, type, title: "New section" };
  const at = { x: 0, y, w: 12, h: type === "section" ? smallestSize(type).h : 8 };
  await edit({ op: "component.add", component, at });
}

/** Focus only a note or heading this editor just added, once the accepted layout is on screen. */
export function useInsertFocus(
  edit: SendOp | undefined,
  layout: Component[] | undefined,
): SendOp | undefined {
  const added = useRef<string | undefined>(undefined);
  const send = useCallback<SendOp>(
    async (...args) => {
      const [op] = args;
      if (
        op.op === "component.add" &&
        (op.component.type === "markdown" || op.component.type === "section")
      ) {
        added.current = op.component.id;
      }
      await edit?.(...args);
    },
    [edit],
  );
  useEffect(() => {
    const id = added.current;
    const item = layout?.find((card) => card.id === id);
    if (!item || !edit) {
      return undefined;
    }
    const tile = document.querySelector(`[data-tile="${CSS.escape(item.id)}"]`);
    if (!tile) {
      return undefined;
    }
    // Markdown can still be loading when the draft's tile appears.
    const observer = new MutationObserver(focus);
    function focus(): void {
      const control = tile?.querySelector<HTMLElement>(
        '[data-edit-menu],input[aria-label="Section title"]',
      );
      if (!control) {
        return;
      }
      observer.disconnect();
      added.current = undefined;
      if (control instanceof HTMLInputElement) {
        control.select();
      } else {
        control.click();
      }
    }
    observer.observe(tile, { childList: true, subtree: true });
    focus();
    return () => {
      observer.disconnect();
    };
  }, [layout, edit]);
  return edit === undefined ? undefined : send;
}

function Choice({
  icon: Icon,
  label,
  onClick,
}: {
  icon: LucideIcon;
  label: string;
  onClick: () => void;
}): ReactNode {
  return (
    <Button variant="ghost" className="justify-start" size="sm" onClick={onClick}>
      <Icon />
      {label}
    </Button>
  );
}

function Choices({
  add,
  summary,
}: {
  add: (type: "markdown" | "section") => Promise<void>;
  summary: () => void;
}): ReactNode {
  return (
    <>
      <Choice icon={FileText} label="Markdown" onClick={() => void add("markdown")} />
      <Choice icon={TextQuote} label="Dynamic summary" onClick={summary} />
      <Choice icon={Heading} label="Section" onClick={() => void add("section")} />
    </>
  );
}
interface InsertProps {
  readonly edit: SendOp;
  readonly y: number;
  readonly empty?: boolean;
}
function InsertTrigger({ y, empty = false }: Omit<InsertProps, "edit">): ReactNode {
  return (
    <PopoverTrigger asChild>
      <button
        type="button"
        data-no-drag
        aria-label={`Insert at row ${String(y)}`}
        className={`flex items-center justify-center text-fg-2 transition-opacity hover:opacity-100 focus-visible:opacity-100 aria-expanded:opacity-100 ${empty ? "mx-auto" : "absolute inset-x-0 h-2 -translate-y-1/2 [@media(hover:hover)]:opacity-0"}`}
      >
        <span className="h-px flex-1 bg-line-strong" />
        <span className="flex size-6 items-center justify-center rounded-full border bg-card shadow-card">
          <Plus className="size-4" />
        </span>
        <span className="h-px flex-1 bg-line-strong" />
      </button>
    </PopoverTrigger>
  );
}

export function Insert({ edit, y, empty = false }: InsertProps): ReactNode {
  const [menu, setMenu] = useState<"choices" | "summary">();
  const inserting = useRef(false);
  const add = async (type: "markdown" | "section"): Promise<void> => {
    setMenu(undefined);
    inserting.current = true;
    await insert(edit, y, type);
  };
  return (
    <Popover
      open={menu !== undefined}
      onOpenChange={(open) => {
        setMenu(open ? "choices" : undefined);
      }}
    >
      <InsertTrigger y={y} empty={empty} />
      <PopoverContent
        aria-label={menu === "summary" ? "Add dynamic summary" : "Insert component"}
        className={
          menu === "summary"
            ? "max-h-[min(80vh,var(--radix-popover-content-available-height))] w-96 overflow-y-auto"
            : "grid w-48 gap-1 p-1"
        }
        sideOffset={10}
        onCloseAutoFocus={(e) => {
          if (inserting.current) {
            e.preventDefault();
            inserting.current = false;
          }
        }}
      >
        {menu === "summary" ? (
          <>
            <p className="mb-3 text-body font-semibold">Add dynamic summary</p>
            <SummaryForm
              y={y}
              edit={edit}
              close={() => {
                setMenu(undefined);
              }}
            />
          </>
        ) : (
          <Choices
            add={add}
            summary={() => {
              setMenu("summary");
            }}
          />
        )}
      </PopoverContent>
    </Popover>
  );
}
