import { field } from "../../inputs/fields.tsx";
import type { CatalogueField } from "@dipper/core/browser";
import { useState, type ReactNode } from "react";
import { useLoad } from "../../data/load.ts";
import { Problem } from "../../states/problem.tsx";
import { catalogueFields } from "./question-api.ts";

export function RequiredData({
  selected,
  onChange,
}: {
  selected: string[];
  onChange: (names: string[]) => void;
}): ReactNode {
  const fields = useLoad(catalogueFields);
  const [query, search] = useState("");
  if (fields.state === "loading") {
    return <p role="status">Finding data…</p>;
  }
  if (fields.state === "failed") {
    return <Problem text={fields.message} />;
  }
  const matching = fields.value.filter((f) =>
    [f.title, f.name].join(" ").toLowerCase().includes(query.toLowerCase().trim()),
  );
  return (
    <fieldset className="grid min-w-0 gap-2">
      <legend>Required data · {selected.length} selected</legend>
      <input
        type="search"
        aria-label="Find required data"
        className={field}
        placeholder="Find a metric or dimension…"
        value={query}
        onChange={(e) => {
          search(e.target.value);
        }}
      />
      <Options matching={matching} selected={selected} onChange={onChange} />
    </fieldset>
  );
}

function Options({
  matching,
  selected,
  onChange,
}: {
  matching: CatalogueField[];
  selected: string[];
  onChange: (items: string[]) => void;
}) {
  return (
    <div className="grid max-h-40 gap-1 overflow-y-auto rounded-control border border-line-faint p-2">
      {matching.length === 0 && <p className="text-fg-2">No matching data is available to you.</p>}
      {matching.slice(0, 100).map((f) => {
        const checked = selected.includes(f.name);
        return (
          <label
            key={f.name}
            className="flex items-center gap-2 rounded-control px-1 py-1 hover:bg-hover"
          >
            <input
              type="checkbox"
              checked={checked}
              onChange={() => {
                onChange(
                  checked ? selected.filter((name) => name !== f.name) : [...selected, f.name],
                );
              }}
            />
            <span className="grid min-w-0 wrap-anywhere">
              {f.title}
              <span className="text-xs text-fg-2">
                {f.kind} · {f.name}
              </span>
            </span>
          </label>
        );
      })}
      {matching.length > 100 && (
        <p className="text-xs text-fg-2">Showing 100 matches. Search to narrow the list.</p>
      )}
    </div>
  );
}
