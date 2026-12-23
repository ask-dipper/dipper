import type { Component } from "@dipper/core/browser";
import { Trash2Icon } from "lucide-react";
import { useState, type ReactNode } from "react";
import { Button } from "../../../vendor/shadcn/button.tsx";
import type { SendOp } from "../../data/app-edit.ts";

/** What each type is called. Every other type is a chart. */
const NAMES: Partial<Record<Component["type"], string>> = {
  markdown: "note",
  dynamic_summary: "dynamic summary",
  kpi: "KPI",
  table: "table",
  driver_tree: "driver tree",
  custom: "component",
};

const label = (component: Component): string =>
  component.type === "section"
    ? `Delete section ${component.title}`
    : `Delete ${NAMES[component.type] ?? "chart"}`;

/** Only grid components can be removed. The draft's Undo restores the original placement. */
export function DeleteComponent({
  component,
  edit,
}: {
  component: Component;
  edit: SendOp;
}): ReactNode {
  const [pending, setPending] = useState(false);
  if (component.at === undefined) {
    return null;
  }
  const section = component.type === "section";
  const name = label(component);
  const remove = async (): Promise<void> => {
    setPending(true);
    try {
      await edit({ op: "component.remove", id: component.id });
    } finally {
      setPending(false);
    }
  };
  return (
    <div
      data-no-drag
      className={
        section
          ? "shrink-0 transition-opacity [@media(hover:hover)]:opacity-0 group-hover/tile:opacity-100 group-focus-within/tile:opacity-100"
          : ""
      }
    >
      <Button
        type="button"
        variant="ghost"
        size={section ? "icon-xs" : "sm"}
        className="text-destructive hover:text-destructive"
        aria-label={name}
        disabled={pending}
        onClick={() => void remove()}
      >
        <Trash2Icon />
        {section ? null : name}
      </Button>
    </div>
  );
}
