import type { Component } from "@dipper/core/browser";
import { Trash2Icon } from "lucide-react";
import { useState, type ReactNode } from "react";
import { Button } from "../../../vendor/shadcn/button.tsx";
import type { SendOp } from "../../data/app-edit.ts";

function label(component: Component): string {
  if (component.type === "section") {
    return `Delete section ${component.title}`;
  }
  if (component.type === "markdown") {
    return "Delete note";
  }
  if (component.type === "dynamic_summary") {
    return "Delete dynamic summary";
  }
  if (component.type === "kpi") {
    return "Delete KPI";
  }
  if (component.type === "table") {
    return "Delete table";
  }
  if (component.type === "driver_tree") {
    return "Delete driver tree";
  }
  if (component.type === "custom") {
    return "Delete component";
  }
  return "Delete chart";
}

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
