// One entry's versions, newest first, and what each one changed. The command leaves out a version
// the person can't read, so two that stand together here are compared as they stand.
import { changesBetween, type ContextItem } from "@dipper/core/browser";
import { useCallback, useState, type ReactNode } from "react";
import { Button } from "../../../vendor/shadcn/button.tsx";
import type { Api } from "../../api.ts";
import type { Clock } from "../../data/clock.ts";
import { useLoad } from "../../data/load.ts";
import type { KnowledgeEntry } from "../../data/knowledge-link.ts";
import { Loaded } from "../../states/loaded.tsx";
import { FieldChanges, VERSIONS } from "./changes.tsx";
import { fromWords } from "./entries.ts";
import { useListing } from "./listing.ts";
import { ShowMore } from "./show-more.tsx";

export type HistoryApi = Pick<Api, "contextHistory" | "getContext">;

interface HistoryProps {
  readonly api: HistoryApi;
  readonly id: string;
  readonly me: string | null;
  readonly clock: Clock;
  /** Counts the changes made on the page, each of which reads the versions again. */
  readonly again: number;
  readonly onOpen: (entry: KnowledgeEntry) => void;
}

interface VersionProps extends Omit<HistoryProps, "id" | "again"> {
  readonly version: ContextItem;
  /** The version before it. Undefined for the first, or while an earlier page isn't here. */
  readonly before: ContextItem | undefined;
}

function Compared({
  api,
  version,
  before,
  clock,
}: VersionProps & { readonly before: ContextItem }) {
  const load = useLoad(
    useCallback(
      async () =>
        Promise.all([
          api.getContext(before.id, before.revision),
          api.getContext(version.id, version.revision),
        ]),
      [api, before.id, before.revision, version.id, version.revision],
    ),
  );
  return (
    <Loaded load={load}>
      {([old, now]) => {
        const changes = changesBetween(old, now);
        return changes.length === 0 ? (
          <p className="text-fg-2">The words are the same.</p>
        ) : (
          <FieldChanges changes={changes} clock={clock} open />
        );
      }}
    </Loaded>
  );
}

function Version(props: VersionProps): ReactNode {
  const { version, before, me, clock, onOpen } = props;
  const [comparing, setComparing] = useState(false);
  const from = fromWords(version, me, clock);
  return (
    <li className="flex flex-col gap-1">
      <p className="wrap-anywhere">
        <span className="font-medium">{version.title}</span>
        <span className="block text-caption text-fg-3">
          {[VERSIONS[version.state], from].filter((part) => part !== "").join(" · ")}
        </span>
      </p>
      <div className="-ml-3 flex flex-wrap">
        <Button
          size="sm"
          variant="ghost"
          className="text-label text-fg-2"
          aria-label={`Open the version from ${from}`}
          onClick={() => {
            onOpen({ id: version.id, revision: version.revision });
          }}
        >
          Open
        </Button>
        {before === undefined ? null : (
          <Button
            size="sm"
            variant="ghost"
            className="text-label text-fg-2"
            aria-expanded={comparing}
            aria-label={`See what changed in the version from ${from}`}
            onClick={() => {
              setComparing(!comparing);
            }}
          >
            See what changed
          </Button>
        )}
      </div>
      {comparing && before !== undefined ? <Compared {...props} before={before} /> : null}
    </li>
  );
}

export function History({ api, id, again, ...props }: HistoryProps): ReactNode {
  const { load, more } = useListing(
    useCallback(async (after?: string) => api.contextHistory(id, after), [api, id]),
    again,
  );
  return (
    <Loaded load={load}>
      {({ items, next, unavailable }) => (
        <div className="flex flex-col gap-3 text-label">
          {unavailable.length === 0 ? null : (
            <p className="text-fg-2">Some earlier versions couldn’t be read.</p>
          )}
          <ul aria-label="Versions" className="flex flex-col gap-3">
            {items.map((version, at) => (
              <Version
                key={version.revision}
                {...{ api, version, ...props }}
                before={items[at + 1]}
              />
            ))}
          </ul>
          {next === undefined ? null : <ShowMore {...more} />}
        </div>
      )}
    </Loaded>
  );
}
