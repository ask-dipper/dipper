import type { ContextOverview, ContextWording } from "@dipper/core/browser";
import { useState, type ReactNode } from "react";
import { Button } from "../../../vendor/shadcn/button.tsx";
import { useAction } from "../../data/action.ts";
import { reportWrote } from "../../data/change-signal.ts";
import { Link } from "../../navigation/router.tsx";
import { Problem } from "../../states/problem.tsx";
import { noteApi, objectPath, contextPath } from "./notes-api.ts";

const fallback = {
  Disabled: "Optional wording is off. The original facts are still here.",
  Unavailable: "The lower-cost model is unavailable. The original facts are still here.",
  Changed: "The sources changed. Check the updated overview before continuing.",
  Capped: "The monthly AI limit has been reached. You can still use the factual overview.",
};
function Used({ view, ids }: { view: ContextOverview; ids: string[] }) {
  const links = [view.object, ...view.dependencies, ...view.notes].filter((entry) =>
    ids.includes(entry.id),
  );
  return (
    <details className="text-xs">
      <summary className="cursor-pointer">Sources · {links.length}</summary>
      <ul className="grid gap-1 pt-2">
        {links.map((row) => (
          <li key={row.id}>
            <Link
              className="text-brand hover:underline"
              href={
                "status" in row ? contextPath(row.id, row.home) : objectPath(row.id, "Overview")
              }
            >
              {row.title} · {"status" in row ? row.status : row.kind}
            </Link>
          </li>
        ))}
      </ul>
    </details>
  );
}
function Generated({
  result,
  view,
  hide,
}: {
  result: Extract<ContextWording, { state: "Ready" }>;
  view: ContextOverview;
  hide: () => void;
}) {
  return (
    <section className="grid min-w-0 gap-2 rounded-control bg-sunken p-3">
      <p className="text-xs text-fg-2">
        AI wording · {result.model}
        {result.cached ? " · Reused" : ""}
      </p>
      <p className="whitespace-pre-line">{result.text}</p>
      <Used view={view} ids={result.sources} />
      <Button
        size="sm"
        variant="ghost"
        className="justify-self-start"
        onClick={() => {
          hide();
        }}
      >
        Hide wording
      </Button>
    </section>
  );
}
export function OptionalWording({ view }: { view: ContextOverview }): ReactNode {
  const [result, set] = useState<ContextWording>();
  const action = useAction({ again: true });
  if (view.wordingModel === undefined) {
    return null;
  }
  if (
    result?.state === "Ready" &&
    result.evidenceKey === view.evidenceKey &&
    result.model === view.wordingModel
  ) {
    return (
      <Generated
        view={view}
        result={result}
        hide={() => {
          set(undefined);
        }}
      />
    );
  }
  return (
    <div className="grid min-w-0 gap-1 text-xs text-fg-2">
      <Button
        size="sm"
        variant="outline"
        className="justify-self-start"
        disabled={action.busy}
        onClick={() => {
          action.run(async () => {
            const answer = await noteApi.wording(view.object.id, view.evidenceKey);
            set(answer);
            reportWrote();
          });
        }}
      >
        {action.busy ? "Writing…" : "Use lower-cost wording"}
      </Button>
      <p>
        Uses {view.wordingModel} for definitions and verified notes. Counts toward monthly AI use
        unless reused.
      </p>
      {result !== undefined && result.state !== "Ready" && (
        <p className="text-foreground" role="status">
          {fallback[result.state]}
        </p>
      )}
      <Problem text={action.problem} />
    </div>
  );
}
