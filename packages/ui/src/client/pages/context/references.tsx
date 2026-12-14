import { Choice } from "../../inputs/fields.tsx";
import type { NoteObject, References } from "@dipper/core/browser";
import { ArrowUpRight, Link2, Unlink } from "lucide-react";
import { useCallback, useState, type ReactNode } from "react";
import { Button } from "../../../vendor/shadcn/button.tsx";
import { useAction } from "../../data/action.ts";
import { Link } from "../../navigation/router.tsx";
import { Problem } from "../../states/problem.tsx";

import { homeOptions } from "../../context/controls.tsx";
import { useCurrent } from "../../data/current.ts";
import { noteApi, contextPath, objectPath } from "../../context/notes-api.ts";

function destination(item: NoteObject): string {
  return item.kind === "Note" ? contextPath(item.id) : objectPath(item.id);
}

function RelationList({
  heading,
  items,
  source,
}: {
  heading: string;
  items: NoteObject[];
  source?: NoteObject;
}): ReactNode {
  const action = useAction({ again: true });
  if (items.length === 0) {
    return null;
  }
  return (
    <div className="grid gap-1.5 text-[14px]">
      <h4 className="text-[12.5px] font-medium text-fg-3">
        {heading} · <span className="tabular-nums">{items.length}</span>
      </h4>
      <div className="divide-y divide-line-faint">
        {items.map((item) => (
          <div key={item.id} className="flex min-w-0 items-center gap-2">
            <Link
              className="-mx-2 flex min-w-0 flex-1 items-center gap-2 rounded-md px-2 py-2 text-foreground transition-colors hover:bg-hover"
              href={destination(item)}
            >
              <span className="mr-auto font-medium wrap-anywhere">{item.title}</span>
              <span className="text-[12.5px] text-fg-3">{item.kind}</span>
              <ArrowUpRight aria-hidden="true" className="size-4 shrink-0 text-fg-3" />
            </Link>
            {source?.canEdit === true && (
              <Button
                aria-label={`Unlink ${item.title}`}
                variant="ghost"
                size="icon-sm"
                disabled={action.busy}
                onClick={() => {
                  action.run(async () =>
                    noteApi.link({ from: source.id, to: item.id, remove: true }),
                  );
                }}
              >
                <Unlink aria-hidden="true" />
              </Button>
            )}
          </div>
        ))}
      </div>
      <Problem text={action.problem} />
    </div>
  );
}

async function destinations(signal: AbortSignal): Promise<NoteObject[]> {
  const [homes, { notes }] = await Promise.all([noteApi.homes(signal), noteApi.list(signal)]);
  return [
    ...notes.map(({ id, title, audience, canEdit }) => ({
      id,
      title,
      audience,
      canEdit,
      kind: "Note",
    })),
    ...homes,
  ];
}

function PickLink({ data, close }: { data: References; close: () => void }) {
  const targets = useCurrent(destinations);
  const [choice, set] = useState("");
  const action = useAction({ again: true });
  if (targets.state === "failed") {
    return <Problem text={targets.message} />;
  }
  if (targets.state === "loading") {
    return (
      <p role="status" className="text-[13px] text-fg-2">
        Looking up items…
      </p>
    );
  }
  const seen = new Set([data.object.id, ...data.links.map((item) => item.id)]);
  const options = targets.value.filter((item) => !seen.has(item.id));
  return (
    <div className="grid gap-3 rounded-control bg-sunken p-4 text-[13px]">
      <label className="grid min-w-0 gap-1.5 font-medium text-foreground">
        Link to
        <Choice
          label="Link to"
          value={choice}
          onChange={set}
          placeholder="Choose a note or item"
          options={homeOptions(options)}
        />
      </label>
      <p className="text-[12.5px] text-fg-2">
        People need access to both items to see the link. This won’t change what Dipper includes.
      </p>
      <div className="flex justify-end gap-2">
        <Button size="sm" variant="outline" onClick={close}>
          Cancel
        </Button>
        <Button
          size="sm"
          disabled={action.busy || !options.some((item) => item.id === choice)}
          onClick={() => {
            action.run(async () => {
              await noteApi.link({ from: data.object.id, to: choice });
              close();
            });
          }}
        >
          Add link
        </Button>
      </div>
      <Problem text={action.problem} />
    </div>
  );
}

export function Relations({ data }: { data: References }): ReactNode {
  const [adding, show] = useState(false);
  const empty = [data.usedBy, data.dependsOn, data.links, data.mentionedIn].every(
    (list) => list.length === 0,
  );
  return (
    <section className="grid min-w-0 gap-3 text-[14px]">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-[13px] font-medium text-fg-3">References</h3>
        {data.object.canEdit && !adding && (
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              show(true);
            }}
          >
            <Link2 aria-hidden="true" />
            Link to an item
          </Button>
        )}
      </div>
      {adding && (
        <PickLink
          data={data}
          close={() => {
            show(false);
          }}
        />
      )}
      <RelationList heading="Used by" items={data.usedBy} />
      <RelationList heading="Depends on" items={data.dependsOn} />
      <RelationList heading="Links" items={data.links} source={data.object} />
      <RelationList heading="Mentioned in" items={data.mentionedIn} />
      {empty && !adding && <p className="text-[13px] text-fg-3">No references to show.</p>}
    </section>
  );
}

export function NoteLinks({
  id,
  initial,
}: {
  id: string;
  initial?: References | undefined;
}): ReactNode {
  const fetcher = useCallback(async (signal: AbortSignal) => noteApi.references(id, signal), [id]);
  const load = useCurrent(initial === undefined ? fetcher : undefined);
  if (initial !== undefined) {
    return <Relations data={initial} />;
  }
  if (load.state === "failed") {
    return <Problem text={load.message} />;
  }
  return load.state === "loading" ? null : <Relations data={load.value} />;
}
