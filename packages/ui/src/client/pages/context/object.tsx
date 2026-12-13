import type { NoteObject, References } from "@dipper/core/browser";
import { ArrowUpRight } from "lucide-react";
import { useCallback, type ReactNode } from "react";
import { Button } from "../../../vendor/shadcn/button.tsx";
import { Segmented } from "../../components/segmented.tsx";
import { Link, navigate, useSearch } from "../../navigation/router.tsx";
import { CardError } from "../../states/tile-states.tsx";
import { select } from "./controls.tsx";
import { useCurrent } from "./live.ts";
import { noteApi, objectPath, contextPath } from "./notes-api.ts";
import { FactualOverview } from "./overview.tsx";
import { Relations, homeName } from "./references.tsx";

export function PickObject({ homes }: { homes: NoteObject[] }): ReactNode {
  return (
    <select
      className={`${select} min-w-0 max-w-full sm:max-w-60`}
      value=""
      aria-label="Open object context"
      onChange={(e) => {
        if (e.target.value !== "") {
          navigate(objectPath(e.target.value));
        }
      }}
    >
      <option value="">Open object context</option>
      {homes.map((home) => (
        <option key={home.id} value={home.id}>
          {homeName(home, homes)}
        </option>
      ))}
    </select>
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
    return <p role="status">Opening item…</p>;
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
