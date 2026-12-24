// A blank starting Home offers a short, editable selection from the visitor's own catalog.
// The same batch of add edits can be applied from chat or the CLI.
import { canBeOnHome, type HomeEdit } from "@dipper/core/browser";
import { useState, type ReactNode } from "react";
import { Checkbox } from "../../../vendor/shadcn/checkbox.tsx";
import { Button } from "../../../vendor/shadcn/button.tsx";
import { listOf } from "../../data/load.ts";
import { newId, useDesk, type Desk } from "./desk.ts";

interface Suggestion {
  readonly kind: "app" | "number";
  readonly name: string;
  readonly title: string;
}

function choices({ apps, metrics }: Desk): Suggestion[] {
  return [
    ...listOf(apps)
      .slice(0, 3)
      .map(({ id, title }) => ({ kind: "app" as const, name: id, title })),
    ...listOf(metrics)
      .filter(canBeOnHome)
      .slice(0, 3)
      .map(({ name, title }) => ({
        kind: "number" as const,
        name,
        title,
      })),
  ];
}

function additions(selected: Suggestion[]): HomeEdit[] {
  const apps = selected.filter((choice) => choice.kind === "app");
  const numbers = selected.filter((choice) => choice.kind === "number");
  return [
    ...apps.map(({ name }, y): HomeEdit => ({
      op: "add",
      item: { id: newId(), kind: "app", target: name },
      x: 0,
      y,
    })),
    ...numbers.map(({ name }, index): HomeEdit => ({
      op: "add",
      item: { id: newId(), kind: "number", metric: name },
      x: 6 + 2 * index,
      y: 0,
    })),
  ];
}

const keyOf = ({ kind, name }: Suggestion) => `${kind}-${name}`;

export function Suggestions(): ReactNode {
  const desk = useDesk();
  const [skip, set] = useState<string[]>([]);
  if (desk.apps.state === "loading" || desk.metrics.state === "loading") {
    return <p role="status">Checking your apps and numbers…</p>;
  }
  const offered = choices(desk);
  const selected = offered.filter((choice) => !skip.includes(keyOf(choice)));
  return (
    <>
      {offered.length === 0 ? <p>No apps or numbers are available right now.</p> : null}
      {offered.map((choice) => {
        const key = keyOf(choice);
        return (
          <label key={key} className="flex cursor-pointer items-center gap-3 text-sm">
            <Checkbox
              checked={!skip.includes(key)}
              onCheckedChange={(on) => {
                set((before) =>
                  on === true ? before.filter((item) => item !== key) : [...before, key],
                );
              }}
            />
            <span className="min-w-0 flex-1">{choice.title}</span>
            <span className="text-[13px] text-fg-3">
              {choice.kind === "app" ? "App" : "Number"}
            </span>
          </label>
        );
      })}
      <div className="flex justify-end gap-2">
        <Button variant="outline" onClick={desk.close}>
          Cancel
        </Button>
        <Button
          disabled={selected.length === 0}
          onClick={() => {
            desk.edit(additions(selected));
            desk.close();
          }}
        >
          Add selected
        </Button>
      </div>
    </>
  );
}
