import { pathOf, type ModelInput, type ModelView } from "@dipper/core/browser";
import { ArrowUpRight, FileCode2 } from "lucide-react";
import { useCallback, type ReactNode } from "react";
import { Button } from "../../../vendor/shadcn/button.tsx";
import { useAction } from "../../data/action.ts";
import { reportWrote } from "../../data/change-signal.ts";
import { Link } from "../../navigation/router.tsx";
import { usePageChat } from "../../page-chat.ts";
import { Problem } from "../../states/problem.tsx";
import { useCurrent } from "../context/live.ts";
import { objectPath } from "../context/notes-api.ts";
import { discoverPath } from "./catalogue-api.ts";
import { modelApi } from "./model-api.ts";
import { DependencyHelp } from "./request.tsx";
import { AddKey } from "./source-key.tsx";

interface Props {
  model: ModelView;
}
const heading = "text-base font-semibold tracking-tight";
const card = "grid min-w-0 gap-3 rounded-card bg-card p-5 shadow-card";

function Setup({ model }: Props) {
  const chat = usePageChat();
  const action = useAction({ again: true });
  if (model.reason !== undefined) {
    return <p className="text-sm text-fg-2">{model.reason}</p>;
  }
  if (model.skill === undefined) {
    if (model.status === "Installed") {
      return null;
    }
    return (
      <div className="grid justify-items-start gap-3">
        <p className="text-fg-2">Developers review and set up data models for the workspace.</p>
        <DependencyHelp requirements={[model.title]} />
      </div>
    );
  }
  if (!chat) {
    return <p>Chat isn’t connected in this workspace.</p>;
  }
  const launch = async () => {
    const live = await modelApi.get(model.id);
    if (live.skill === undefined || live.status !== model.status || live.skill !== model.skill) {
      reportWrote();
      return;
    }
    chat.ask({ text: `/${live.skill}` });
  };
  return (
    <div className="grid justify-items-start gap-2">
      <Button
        disabled={action.busy}
        onClick={() => {
          action.run(launch);
        }}
      >
        {model.installed ? "Review update in chat" : "Set up in chat"}
      </Button>
      <p className="text-xs text-fg-2">
        Review the choices, draft changes and checks before agreeing to publish.
      </p>
      <Problem text={action.problem} />
    </div>
  );
}

function Different({ model }: Props) {
  if (model.status !== "Update available") {
    return null;
  }
  return (
    <section className={card}>
      <h2 className={heading}>Review changes</h2>
      <p className="text-fg-2">
        These files differ from Dipper’s standard setup. Some differences may be your team’s
        choices. Keep them unless your team asks for a change.
      </p>
      {model.changes.map((file) => (
        <div key={file.path} className="flex items-start gap-2 text-xs">
          <FileCode2 className="size-4 shrink-0 text-fg-2" />
          <code className="min-w-0 flex-1">{file.path}</code>
          <span>{file.change}</span>
        </div>
      ))}
      {!model.changes.length && (
        <p className="text-xs text-fg-2">Your developers can see which files differ.</p>
      )}
    </section>
  );
}
function MemberList({ items, live = false }: { items: ModelView["metrics"]; live?: boolean }) {
  return (
    <dl className="grid gap-3">
      {items.map((item) => (
        <div key={item.name} className="grid gap-1">
          <dt className="font-medium">
            {live ? (
              <Link
                href={pathOf({ page: "metrics", metric: item.name })}
                className="inline-flex items-center gap-1 text-info hover:underline"
              >
                {item.title}
                <ArrowUpRight className="size-3" />
              </Link>
            ) : (
              item.title
            )}
          </dt>
          <dd className="text-fg-2">{item.definition}</dd>
        </div>
      ))}
    </dl>
  );
}

function Definitions({ model }: Props) {
  return (
    <>
      {model.current.length > 0 && (
        <section className={card}>
          <h2 className={heading}>Available to you in this workspace</h2>
          <MemberList items={model.current.slice(0, 3)} live />
          {model.current.length > 3 && (
            <details>
              <summary className="mb-3 cursor-pointer text-info">
                All other workspace metrics
              </summary>
              <MemberList items={model.current.slice(3)} live />
            </details>
          )}
        </section>
      )}
      <section className={card}>
        <h2 className={heading}>Standard definitions</h2>
        {model.installed && (
          <p className="text-xs text-fg-2">
            Your workspace may use different definitions. Open a workspace metric to check the
            current calculation.
          </p>
        )}
        <MemberList items={model.metrics.slice(0, 3)} />
        {model.metrics.length > 3 && (
          <details>
            <summary className="mb-3 cursor-pointer text-info">
              More metrics · {model.metrics.length - 3}
            </summary>
            <MemberList items={model.metrics.slice(3)} />
          </details>
        )}
        <details className="border-t border-line-faint pt-3">
          <summary className="mb-3 cursor-pointer font-medium">
            Split by · {model.splits.length} dimensions
          </summary>
          <MemberList items={model.splits} />
        </details>
      </section>
    </>
  );
}

function inputStatus(row: ModelInput): string {
  if (!row.available) {
    return "Source tables unavailable";
  }
  if (row.key === "Missing") {
    return "Needs a key";
  }
  if (row.key === "Unknown") {
    return "Key status unavailable";
  }
  return row.active ? "Loading" : "Off · key set";
}

function Tables({ model }: Props) {
  const keyForms = new Set<string>();
  const showForm = (row: ModelInput) => {
    const group = row.keyGroup ?? row.source;
    if (!model.canEnterKeys || !row.form || row.key !== "Missing" || keyForms.has(group)) {
      return false;
    }
    keyForms.add(group);
    return true;
  };
  return (
    <section className={card}>
      <h2 className={heading}>Source tables</h2>
      {model.inputs.map((row) => (
        <div key={row.source} className="grid gap-2 border-b border-line-faint pb-3">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            {row.connector !== undefined ? (
              <Link
                className="inline-flex items-center gap-1 text-info hover:underline"
                href={discoverPath(row.connector)}
              >
                {row.title}
                <ArrowUpRight className="size-3" />
              </Link>
            ) : (
              row.title
            )}
            <span className="text-xs text-fg-2">{inputStatus(row)}</span>
          </div>
          <ul className="grid gap-1 font-mono text-xs text-fg-2">
            {row.tables.map((table) => (
              <li key={table}>{table}</li>
            ))}
          </ul>
          {showForm(row) && <AddKey row={{ ...row, named: false }} />}
        </div>
      ))}
      <h2 className={heading}>Tables it builds</h2>
      <ul className="flex flex-wrap gap-2 font-mono text-xs">
        {model.outputs.map((name) => (
          <li key={name} className="rounded-chip bg-sunken px-2 py-1">
            {name}
          </li>
        ))}
      </ul>
    </section>
  );
}

function Choices({ model }: Props) {
  return (
    <section className={card}>
      <h2 className={heading}>What Dipper will ask</h2>
      {model.questions.map((x) => (
        <div className="grid gap-1" key={x.question}>
          <p className="font-medium">{x.question}</p>
          <p className="text-fg-2">
            <span className="text-xs">Default · </span>
            {x.usual}
          </p>
        </div>
      ))}
    </section>
  );
}
function Preview({ model }: Props) {
  return (
    <>
      {model.published && (
        <p className="text-xs text-fg-2">
          First published by {model.published.by} on{" "}
          {new Date(model.published.at).toLocaleDateString()}
        </p>
      )}
      <Different model={model} />
      <Setup model={model} />
      <Definitions model={model} />
      <Tables model={model} />
      <Choices model={model} />
      {model.enables.length > 0 && (
        <section className="grid gap-2">
          <h2 className={heading}>What you can do with these numbers</h2>
          {model.enables.map((item) => (
            <Link key={item.id} className="text-info hover:underline" href={discoverPath(item.id)}>
              {item.title}
            </Link>
          ))}
        </section>
      )}
      <Link href={objectPath(model.id)} className="text-info hover:underline">
        Context and references
      </Link>
    </>
  );
}

export function ModelPage({ id, children }: { id: string; children: ReactNode }): ReactNode {
  const load = useCurrent(
    useCallback(async (signal: AbortSignal) => modelApi.get(id, signal), [id]),
  );
  if (load.state === "loading") {
    return <p role="status">Checking definitions…</p>;
  }
  if (load.state === "failed") {
    return <Problem text={load.message} />;
  }
  return (
    <>
      <Preview model={load.value} />
      <div className="border-t border-line-faint pt-3">{children}</div>
    </>
  );
}
