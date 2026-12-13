import type { NoteObject, References } from "@dipper/core/browser";
import { ArrowUpRight, Link2, Unlink } from "lucide-react";
import { useCallback, useState, type ReactNode } from "react";
import { Button } from "../../../vendor/shadcn/button.tsx";
import { useAction } from "../../data/action.ts";
import { Link } from "../../navigation/router.tsx";
import { Problem } from "../../states/problem.tsx";
import { select } from "./controls.tsx";
import { useCurrent } from "./live.ts";
import { noteApi, contextPath, objectPath } from "./notes-api.ts";

function destination(item: NoteObject): string {
  return item.kind === "Note" ? contextPath(item.id) : objectPath(item.id);
}
export function RelationList({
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
    <section className="grid gap-2 text-sm">
      <h3 className="font-semibold">
        {heading} · {items.length}
      </h3>
      {items.map((item) => (
        <div key={item.id} className="flex min-w-0 items-center gap-2 border-t border-line-faint">
          <Link
            className="flex min-w-0 flex-1 items-center gap-2 py-3 text-info hover:underline"
            href={destination(item)}
          >
            <span className="mr-auto wrap-anywhere">{item.title}</span>
            <span className="text-xs text-fg-2">{item.kind}</span>
            <ArrowUpRight className="size-4 shrink-0" />
          </Link>
          {source?.canEdit === true && (
            <Button
              aria-label={`Unlink ${item.title}`}
              variant="ghost"
              size="xs"
              disabled={action.busy}
              onClick={() => {
                action.run(async () =>
                  noteApi.link({ from: source.id, to: item.id, remove: true }),
                );
              }}
            >
              <Unlink />
            </Button>
          )}
        </div>
      ))}
      <Problem text={action.problem} />
    </section>
  );
}
export function homeName(item: NoteObject, homes: NoteObject[]): string {
  const parent =
    item.parent === undefined ? "" : `${homes.find((h) => h.id === item.parent)?.title ?? ""} / `;
  return `${item.kind} · ${parent}${item.title}`;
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
    return <p role="status">Looking up items…</p>;
  }
  const seen = new Set([data.object.id, ...data.links.map((item) => item.id)]);
  const options = targets.value.filter((item) => !seen.has(item.id));
  return (
    <div className="grid gap-3 text-sm">
      <label className="grid min-w-0 gap-2">
        Link to
        <select
          aria-label="Link to"
          className={`${select} max-w-full min-w-0`}
          value={choice}
          onChange={(e) => {
            set(e.target.value);
          }}
        >
          <option value="">Choose a note or item</option>
          {options.map((item) => (
            <option value={item.id} key={item.id}>
              {homeName(item, options)}
            </option>
          ))}
        </select>
      </label>
      <p className="text-xs text-fg-2">
        People need access to both items to see the link. This won’t change what Dipper includes.
      </p>
      <div className="flex gap-2">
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
        <Button size="sm" variant="ghost" onClick={close}>
          Cancel
        </Button>
      </div>
      <Problem text={action.problem} />
    </div>
  );
}
export function Relations({ data }: { data: References }): ReactNode {
  const [adding, show] = useState(false);
  return (
    <section className="grid min-w-0 gap-4 text-sm">
      <RelationList heading="Used by" items={data.usedBy} />
      <RelationList heading="Depends on" items={data.dependsOn} />
      <RelationList heading="Links" items={data.links} source={data.object} />
      <RelationList heading="Mentioned in" items={data.mentionedIn} />
      {data.object.canEdit &&
        (adding ? (
          <PickLink
            data={data}
            close={() => {
              show(false);
            }}
          />
        ) : (
          <Button
            className="justify-self-start"
            variant="secondary"
            size="sm"
            onClick={() => {
              show(true);
            }}
          >
            <Link2 />
            Link to an item
          </Button>
        ))}
      {[data.usedBy, data.dependsOn, data.links, data.mentionedIn].every(
        (list) => list.length === 0,
      ) && <p className="text-xs text-fg-2">No references to show.</p>}
    </section>
  );
}
export function NoteLinks({ id }: { id: string }): ReactNode {
  const load = useCurrent(
    useCallback(async (signal: AbortSignal) => noteApi.references(id, signal), [id]),
  );
  if (load.state === "failed") {
    return <Problem text={load.message} />;
  }
  return load.state === "loading" ? null : <Relations data={load.value} />;
}
