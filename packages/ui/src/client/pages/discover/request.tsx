import { RequestPreview, RequestView } from "@dipper/core/browser";
import { useCallback, useState, type ReactNode } from "react";
import { Button } from "../../../vendor/shadcn/button.tsx";
import { run } from "../../api.ts";
import { useAction } from "../../data/action.ts";
import { reportWrote } from "../../data/change-signal.ts";
import { useLoad } from "../../data/load.ts";
import { Link } from "../../navigation/router.tsx";
import { usePageChat } from "../../page-chat.ts";
import { Problem } from "../../states/problem.tsx";
import { field, select } from "../context/controls.tsx";
import { discoverPath } from "./catalogue-api.ts";

function Send({ plan }: { plan: RequestPreview }) {
  const { developers, instruction, dependency, audience, request } = plan;
  const action = useAction({ again: true });
  const reroute = request?.reroute === true;
  if (request && request.status !== "Cancelled" && !request.reroute) {
    return (
      <div className="grid gap-2">
        <Link className="text-info hover:underline" href={discoverPath(request.id, true)}>
          {dependency} · {request.status}
        </Link>
        {request.status === "Fulfilled" && (
          <p className="text-xs text-fg-2">Ready for setup. Check the result separately.</p>
        )}
      </div>
    );
  }
  return (
    <div className="grid gap-3 text-sm wrap-anywhere">
      {reroute && <p>Your original reviewers no longer have access.</p>}
      {developers.length > 0 && (
        <p>
          <strong>Workspace developers</strong>
          <br />
          {developers.join(", ")}
        </p>
      )}
      <p className="text-xs text-fg-2">{instruction}</p>
      {developers.length > 0 && (
        <Button
          size="sm"
          disabled={action.busy}
          onClick={() => {
            action.run(async () => {
              await run("request.send", { dependency, audience }, RequestView);
              reportWrote();
            });
          }}
        >
          {reroute ? "Update recipients" : "Send request"}
        </Button>
      )}
      <Problem text={action.problem} />
    </div>
  );
}
export function RequestPlan({ dependency }: { dependency: string }): ReactNode {
  const load = useLoad(
    useCallback(
      async (signal: AbortSignal) => run("request.preview", { dependency }, RequestPreview, signal),
      [dependency],
    ),
  );
  if (load.state === "failed") {
    return <Problem text={load.message} />;
  }
  if (load.state === "loading") {
    return <p role="status">Checking who can help…</p>;
  }
  return <Send plan={load.value} />;
}
export function DependencyHelp({ requirements }: { requirements: string[] }): ReactNode {
  const [choice, set] = useState<string>();
  if (requirements.length === 0) {
    return null;
  }
  if (choice === undefined) {
    return (
      <Button
        size="sm"
        variant="secondary"
        onClick={() => {
          set(requirements[0]);
        }}
      >
        Request developer help
      </Button>
    );
  }
  return (
    <div className="grid min-w-0 gap-3 rounded-card bg-card p-3 text-sm shadow-card">
      <label className="grid gap-2">
        Missing dependency
        <select
          className={`${select} min-w-0`}
          value={choice}
          onChange={(e) => {
            set(e.target.value);
          }}
        >
          {requirements.map((name) => (
            <option key={name}>{name}</option>
          ))}
        </select>
      </label>
      <RequestPlan key={choice} dependency={choice} />
      <Button
        size="xs"
        variant="ghost"
        onClick={() => {
          set(undefined);
        }}
      >
        Close
      </Button>
    </div>
  );
}

function Review({ request }: { request: RequestView }) {
  const action = useAction({ again: true });
  const [evidence, edit] = useState("");
  const chat = usePageChat();
  const { id, version, dependency } = request;
  if (request.canCancel && !request.canReview) {
    return <Cancel request={request} />;
  }
  if (!request.canReview) {
    return null;
  }
  return (
    <div className="grid max-w-xl gap-3">
      {chat && (
        <Button
          className="justify-self-start"
          variant="secondary"
          onClick={() => {
            chat.ask({
              text: `Check the workspace setup needed for request ${
                id
              }. Show me what’s ready and ask before making changes.`,
            });
          }}
        >
          Review setup with Dipper
        </Button>
      )}
      <label className="grid gap-2">
        How did you confirm {dependency} is available?
        <textarea
          className={field}
          maxLength={500}
          value={evidence}
          onChange={(e) => {
            edit(e.target.value);
          }}
        />
      </label>
      <p className="text-xs text-fg-2">
        The requester will see your evidence. Exclude credentials and private data. This only marks
        the dependency ready for setup.
      </p>
      <Button
        className="justify-self-start"
        disabled={action.busy || evidence.trim() === ""}
        onClick={() => {
          action.run(async () => {
            await run("request.fulfil", { id, version, evidence }, RequestView);
            reportWrote();
          });
        }}
      >
        Confirm ready for setup
      </Button>
      <Problem text={action.problem} />
    </div>
  );
}
export function RequestDetail({ id }: { id: string }): ReactNode {
  const load = useLoad(
    useCallback(
      async (signal: AbortSignal) => run("request.get", { id }, RequestView, signal),
      [id],
    ),
  );
  if (load.state === "failed") {
    return <Problem text={load.message} />;
  }
  if (load.state === "loading") {
    return <p role="status">Opening request…</p>;
  }
  const request = load.value;
  return (
    <section className="grid max-w-xl gap-4 rounded-card bg-card p-6 shadow-card">
      <p>
        Requested by {request.requester} · {request.at.slice(0, 10)}
      </p>
      <p className="text-fg-2">
        Workspace developers · {request.developers.join(", ") || "None available"}
      </p>
      {request.reroute && <RequestPlan dependency={request.dependency} />}
      {request.evidence !== undefined && (
        <>
          <p className="whitespace-pre-wrap">{request.evidence}</p>
          <p className="text-fg-2">
            Confirmed by {request.resolvedBy} · {request.resolvedAt?.slice(0, 10)}. Check the result
            after setup.
          </p>
        </>
      )}
      <Review request={request} />
    </section>
  );
}

function Cancel({ request: { id, version } }: { request: RequestView }) {
  const action = useAction({ again: true });
  return (
    <div>
      <Button
        variant="secondary"
        disabled={action.busy}
        onClick={() => {
          action.run(async () => {
            await run("request.cancel", { id, version }, RequestView);
            reportWrote();
          });
        }}
      >
        Cancel request
      </Button>
      <Problem text={action.problem} />
    </div>
  );
}
