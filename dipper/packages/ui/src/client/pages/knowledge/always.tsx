// What Dipper has in front of it before every answer, and what that costs each time. An admin can
// look at it as someone else has it, since who can read an entry and who always gets it differ.
import type { ContextAlways, ContextItem } from "@dipper/core/browser";
import { useCallback, useState, type ReactNode } from "react";
import { cn } from "../../../vendor/shadcn/utils.ts";
import type { Api, Session } from "../../api.ts";
import { CARD } from "../../components/card-style.ts";
import { More } from "../../components/more.tsx";
import { counted } from "../../data/format.ts";
import type { KnowledgeEntry } from "../../data/knowledge-link.ts";
import { listOf, useLoad } from "../../data/load.ts";
import { PillChoice } from "../../inputs/fields.tsx";
import { Loaded } from "../../states/loaded.tsx";
import { audienceWords } from "./delivery.ts";
import { KINDS } from "./entries.ts";

export type AlwaysApi = Pick<Api, "getAlways" | "listAccess">;

interface AlwaysProps {
  readonly api: AlwaysApi;
  readonly session: Session;
  /** Whether the workspace can keep notes. While it can't, the page already says so. */
  readonly ready: boolean;
  /** Counts the changes made on the page, each of which reads this again. */
  readonly again: number;
  readonly onOpen: (entry: KnowledgeEntry) => void;
}

function summary({ items, estimatedTokens }: ContextAlways): string {
  return items.length === 0
    ? "nothing yet"
    : `${counted(items.length, "entry", "entries")}, about ${counted(estimatedTokens, "token", "tokens")}`;
}

function PreviewAs({
  api,
  me,
  as,
  onPick,
}: {
  readonly api: AlwaysApi;
  readonly me: string | null;
  readonly as: string;
  readonly onPick: (email: string) => void;
}): ReactNode {
  const people = listOf(useLoad(useCallback(async () => (await api.listAccess()).people, [api])));
  return (
    <div>
      <PillChoice
        label="Preview as"
        value={as}
        options={[
          { value: "", label: "You" },
          ...people
            .filter(({ email }) => email !== me)
            .map(({ email }) => ({ value: email, label: email })),
        ]}
        onChange={onPick}
      />
    </div>
  );
}

function AlwaysItem({
  item,
  onOpen,
}: Pick<AlwaysProps, "onOpen"> & { readonly item: ContextItem }): ReactNode {
  const { id, type, title, alwaysFor } = item;
  return (
    <li className="flex flex-col gap-0.5">
      {type === "preference" ? (
        // A preference has no page of its own. It is under About you.
        <span className="text-label font-medium wrap-anywhere text-foreground">{title}</span>
      ) : (
        <button
          type="button"
          onClick={() => {
            onOpen({ id });
          }}
          className="self-start text-left text-label font-medium wrap-anywhere text-foreground underline underline-offset-2 hover:text-fg-2"
        >
          {title}
        </button>
      )}
      <span className="text-caption text-fg-3">
        {KINDS[type].one}
        {alwaysFor === undefined ? "" : ` · Only for ${audienceWords(alwaysFor)}`}
      </span>
    </li>
  );
}

export function AlwaysRead({ api, session, ready, again, onOpen }: AlwaysProps): ReactNode {
  const [as, setAs] = useState("");
  const load = useLoad(
    useCallback(async () => api.getAlways(as === "" ? undefined : as), [api, as]),
    { again },
  );
  const whose = as === "" ? "In every answer" : `In every answer for ${as}`;
  return (
    <section aria-label="In every answer" className={cn(CARD, "px-5 py-3")}>
      <More label={load.state === "loaded" ? `${whose}: ${summary(load.value)}` : whose}>
        <div className="flex flex-col gap-3 pt-1">
          <p className="text-label text-fg-2">
            Dipper reads these before it answers, whatever the question.
          </p>
          {session.admin ? (
            <PreviewAs api={api} me={session.current} as={as} onPick={setAs} />
          ) : null}
          {as === "" ? null : (
            <p className="text-caption text-fg-3">
              This leaves out anything you can’t read yourself.
            </p>
          )}
          <Loaded load={load}>
            {({ items, unavailable }) => (
              <>
                {!ready || unavailable.length === 0 ? null : (
                  <p role="status" className="text-label text-fg-2">
                    Dipper couldn’t read everything, so something may be missing:{" "}
                    {unavailable.join(", ")}
                  </p>
                )}
                {items.length === 0 ? (
                  <p className="text-label text-fg-3">Nothing here.</p>
                ) : (
                  <ul className="flex flex-col gap-2.5">
                    {items.map((item) => (
                      <AlwaysItem key={item.id} item={item} onOpen={onOpen} />
                    ))}
                  </ul>
                )}
              </>
            )}
          </Loaded>
        </div>
      </More>
    </section>
  );
}
