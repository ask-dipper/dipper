import { Choice } from "../../inputs/fields.tsx";
import { Dipping } from "../../states/dipping.tsx";
import type { NoteObject, References } from "@dipper/core/browser";
import { ArrowUpRight } from "lucide-react";
import { useCallback, type ReactNode } from "react";
import { Button } from "../../../vendor/shadcn/button.tsx";
import { Segmented } from "../../components/segmented.tsx";
import { Link, navigate, useSearch } from "../../navigation/router.tsx";
import { CardError } from "../../states/tile-states.tsx";

import { useCurrent } from "../../data/current.ts";
import { noteApi, objectPath, contextPath } from "../../context/notes-api.ts";
import { FactualOverview } from "../../context/overview.tsx";
import { homeOptions } from "../../context/controls.tsx";
import { Relations } from "./references.tsx";

export function PickObject({ homes }: { homes: NoteObject[] }): ReactNode {
  return (
    <Choice
      className="max-w-60"
      label="Open object context"
      value=""
      options={homeOptions(homes)}
      onChange={(id) => {
        navigate(objectPath(id));
      }}
    />
  );
}
const tabs = ["Overview", "Context", "References"].map((value) => ({ label: value, value }));
export function ObjectPage({
  id,
  children,
}: {
  id: string;
  children: (data: References) => ReactNode;
}): ReactNode {
  const load = useCurrent(
    useCallback(async (signal: AbortSignal) => noteApi.references(id, signal), [id]),
  );
  const tab = new URLSearchParams(useSearch()).get("tab") ?? "Context";
  if (load.state === "failed") {
    return <CardError heading="Can’t open this item" message={load.message} onRetry={load.retry} />;
  }
  if (load.state === "loading") {
    return <Dipping label="Opening item…" />;
  }
  const { object } = load.value;
  return (
    <>
      <ObjectHeading object={object} tab={tab} />
      {tab === "References" ? (
        <div className="rounded-card bg-card p-5 shadow-card">
          <Relations data={load.value} />
        </div>
      ) : tab === "Overview" ? (
        <div className="rounded-card bg-card p-5 shadow-card">
          <FactualOverview id={id} />
        </div>
      ) : (
        children(load.value)
      )}
    </>
  );
}

function ObjectHeading({ object, tab }: { object: NoteObject; tab: string }) {
  const id = object.id;
  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div className="grid min-w-0 gap-1">
        <h1 className="text-[28px] font-bold tracking-tight wrap-anywhere">{object.title}</h1>
        <p className="text-sm text-fg-2">
          {object.kind} · {object.audience}
        </p>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {object.path !== undefined && (
          <Button size="sm" variant="ghost" asChild>
            <Link href={object.path}>
              Open {object.kind.toLowerCase()}
              <ArrowUpRight />
            </Link>
          </Button>
        )}
        {object.parent !== undefined && (
          <Button size="sm" variant="ghost" asChild>
            <Link href={objectPath(object.parent)}>Parent app</Link>
          </Button>
        )}
        <Button size="sm" variant="ghost" asChild>
          <Link href={contextPath()}>All context</Link>
        </Button>
        <Segmented
          label="Object view"
          look="view"
          choices={tabs}
          value={tab}
          onChange={(value) => {
            navigate(objectPath(id, value));
          }}
        />
      </div>
    </div>
  );
}
