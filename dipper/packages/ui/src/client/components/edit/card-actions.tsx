import type { Component } from "@dipper/core/browser";
import { Copy, RotateCcw } from "lucide-react";
import { useState, type ReactNode } from "react";
import { Button } from "../../../vendor/shadcn/button.tsx";
import { update, type SendOp } from "../../data/app-edit.ts";
import { DeleteComponent } from "./delete-component.tsx";

/** Reset appearance, never the fields, labels, targets or shared scale membership. */
function resetFields(component: Component): Record<string, unknown> {
  const keys = ["format", "formats", "colors", "strokes", "cells", "right_axis"].filter(
    (key) => key in component,
  );
  const set: Record<string, unknown> = Object.fromEntries(keys.map((key) => [key, null]));
  if ("y_axis" in component) {
    const axis = component.y_axis;
    if ("min" in axis || "max" in axis) {
      set["y_axis"] = "scale" in axis ? { scale: axis.scale } : null;
    }
  }
  return set;
}

export function CardActions({
  component,
  edit,
  send,
}: {
  component: Component;
  edit: SendOp;
  send: SendOp;
}): ReactNode {
  const [busy, setBusy] = useState(false);
  const reset = resetFields(component);
  const { at, ...fields } = component;
  async function duplicate(): Promise<void> {
    if (!at) {
      return;
    }
    setBusy(true);
    try {
      const id = `${component.type}_${crypto.randomUUID().replaceAll("-", "")}`;
      await send({
        op: "component.add",
        component: { ...fields, id },
        at: { ...at, y: at.y + at.h },
      });
    } finally {
      setBusy(false);
    }
  }
  const formatted = Object.keys(reset).length > 0;
  if (!at && !formatted) {
    return null;
  }
  return (
    <div className="flex flex-wrap items-center gap-1 border-t pt-3">
      {at ? (
        <Button size="sm" variant="ghost" disabled={busy} onClick={() => void duplicate()}>
          <Copy />
          Duplicate
        </Button>
      ) : null}
      {formatted ? (
        <Button size="sm" variant="ghost" onClick={() => void edit(update(component.id, reset))}>
          <RotateCcw />
          Reset formatting
        </Button>
      ) : null}
      {at ? (
        <div className={formatted ? "w-full border-t mt-2 pt-3" : "ml-auto"}>
          <DeleteComponent component={component} edit={send} />
        </div>
      ) : null}
    </div>
  );
}
