import {
  connectorKeyLabels,
  unused,
  type ConnectorSource,
  type ConnectorView,
} from "@dipper/core/browser";
import { KeyRound, ArrowUpRight } from "lucide-react";
import type { ReactNode } from "react";
import { Button } from "../../../vendor/shadcn/button.tsx";
import { ConfirmRemove } from "../../components/confirm-remove.tsx";
import { api } from "../../api.ts";
import { reportWrote } from "../../data/change-signal.ts";
import { useClock, type Clock } from "../../data/clock.ts";
import { dayOf } from "../../data/when.ts";
import { useAction } from "../../data/action.ts";
import { usePageChat } from "../../page-chat.ts";
import { Link } from "../../navigation/router.tsx";
import { Problem } from "../../states/problem.tsx";
import { objectPath } from "../../context/notes-api.ts";
import { SetupDetail } from "./setup-detail.tsx";
import { connectorApi } from "./connector-api.ts";
import { discoverPath } from "../../navigation/discover.ts";
import { DependencyHelp } from "./request.tsx";
import { AddKey } from "./source-key.tsx";

function Configure({ id, row }: { id: string; row?: ConnectorSource }) {
  const chat = usePageChat();
  const action = useAction({ again: true });
  if (!chat) {
    return <p className="text-xs text-fg-2">Chat isn’t connected in this workspace.</p>;
  }
  const ask = async () => {
    const current = await connectorApi.get(id);
    if (!current.developer || !current.available) {
      reportWrote();
      return;
    }
    if (!row) {
      chat.ask({
        text: "Help me build a connector for a tool outside the standard library. Ask which API and data I need, then draft a custom pipe with source.pipe.draft. Use the secure form for keys and wait for my review before publishing.",
      });
      return;
    }
    const source = current.sources.find(
      (s) => s.source === row.source && s.connection === row.connection,
    );
    if (!source || source.active) {
      reportWrote();
      return;
    }
    const name =
      source.connection === undefined ? source.source : `${source.source}.${source.connection}`;
    chat.ask({
      text: `Help me turn on ${name}. Ask for the settings and schedule, use source.key.form for credentials, then review them with me before adding the source with source.add.`,
    });
  };
  return (
    <div className="grid justify-items-start gap-2">
      <Button
        size="sm"
        disabled={action.busy}
        data-dipper-launch=""
        onClick={() => {
          action.run(ask);
        }}
      >
        {row ? "Turn on" : "Build a connector"}
      </Button>
      <Problem text={action.problem} />
    </div>
  );
}

function Usage({ row, clock }: { row: ConnectorSource; clock: Clock | undefined }) {
  const installed = row.uses.filter((x) => x.installed);
  const other = row.uses.filter((x) => !x.installed);
  return (
    <>
      {row.active && (
        <div className="grid gap-1">
          {unused(row) && <p className="font-medium text-warning">Nothing reads it</p>}
          {!row.readersKnown && <p>Couldn’t check which workspace models read this source.</p>}
          {row.readers.length > 0 && <p>Used by {row.readers.join(", ")}</p>}
          {installed.map((x) => (
            <Link className="text-info hover:underline" key={x.id} href={discoverPath(x.id)}>
              Used by {x.title}
            </Link>
          ))}
          {row.enabled && (
            <p className="text-xs text-fg-2">
              Turned on by {row.enabled.by} on{" "}
              {clock && dayOf(row.enabled.at, clock.now, clock.timezone)}
            </p>
          )}
        </div>
      )}
      {other.length > 0 && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
          <span className="text-fg-2">Could be used by</span>
          {other.map((x) => (
            <Link
              key={x.id}
              href={discoverPath(x.id)}
              className="inline-flex items-center gap-1 text-info hover:underline"
            >
              {x.title}
              <ArrowUpRight className="size-3" />
            </Link>
          ))}
        </div>
      )}
    </>
  );
}

function Status({ row }: { row: ConnectorSource }) {
  return (
    <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
      <h3 className="font-semibold">{sourceTitle(row)}</h3>
      <span className={row.active ? "text-xs text-good" : "text-xs text-fg-2"}>
        {row.active ? "Loading" : "Off"}
      </span>
      <span className="text-xs text-fg-2">
        {row.fastest === undefined
          ? "Manual only"
          : `Fastest · ${row.fastest.replaceAll("_", " ")}`}
      </span>
    </div>
  );
}
function sourceTitle(row: ConnectorSource): string {
  return row.connection === undefined ? row.title : `${row.title} · ${row.connection}`;
}
function Settings({ row, view }: { row: ConnectorSource; view: ConnectorView }) {
  if (!view.developer) {
    return null;
  }
  if (!row.active) {
    return <Configure row={row} id={view.id} />;
  }
  if (!unused(row)) {
    return null;
  }
  return (
    <div className="grid justify-items-start gap-2">
      <p className="text-xs text-fg-2">
        Turning off stops future loads and schedules. Loaded data and key stay in place.
      </p>
      <ConfirmRemove
        action="Turn off"
        name={sourceTitle(row)}
        onConfirm={async () => {
          await connectorApi.remove(row);
          reportWrote();
        }}
      />
    </div>
  );
}
function KeyStatus({ row, developer }: { row: ConnectorSource; developer: boolean }) {
  return (
    <div className="grid gap-2">
      <span className="inline-flex items-center gap-2 text-sm">
        <KeyRound className="size-4 text-fg-2" />
        {connectorKeyLabels[row.key]}
      </span>
      {developer && <AddKey row={row} />}
    </div>
  );
}
interface CardProps {
  readonly row: ConnectorSource;
  readonly view: ConnectorView;
  readonly clock: Clock | undefined;
}
function Card({ row, view, clock }: CardProps) {
  return (
    <section
      aria-label={sourceTitle(row)}
      className="grid min-w-0 gap-3 rounded-card bg-card p-5 shadow-card"
    >
      <Status row={row} />
      <Usage row={row} clock={clock} />
      {row.tables.length > 0 && (
        <details className="text-xs text-fg-2">
          <summary className="cursor-pointer py-1 hover:text-foreground">
            {row.tables.length} {row.tables.length === 1 ? "source table" : "source tables"}
          </summary>
          <ul className="mt-2 grid gap-1 font-mono">
            {row.tables.map((table) => (
              <li key={table}>{table}</li>
            ))}
          </ul>
        </details>
      )}
      {!view.sharedKey && <KeyStatus row={row} developer={view.developer} />}
      <Settings view={view} row={row} />
    </section>
  );
}

function SourceList({ view }: { view: ConnectorView }) {
  const first = view.sources[0];
  const missing = view.sources.filter((s) => !s.active).map((s) => s.title);
  const clock = useClock(api);
  return (
    <>
      {view.sharedKey && first && <KeyStatus developer={view.developer} row={first} />}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-lg font-semibold">Available data · {view.sources.length}</h2>
        <Link className="text-sm text-info hover:underline" href={objectPath(view.id)}>
          Context and references
        </Link>
      </div>
      {!view.developer && <DependencyHelp requirements={missing} />}
      <div className="grid min-w-0 gap-3">
        {view.sources.map((row, i) => (
          <Card
            key={`${row.source}:${row.connection ?? String(i)}`}
            row={row}
            view={view}
            clock={clock}
          />
        ))}
      </div>
    </>
  );
}

function Build({ view }: { view: ConnectorView }) {
  if (!view.available) {
    return <p>Ask your workspace administrator to check the installed Pipelines contract.</p>;
  }
  if (!view.developer) {
    return <p>Your workspace’s developers build connectors for tools outside this list.</p>;
  }
  return (
    <>
      <p>
        Describe the API and the data you need. You can check the draft before publishing it. Always
        enter credentials in the secure form.
      </p>
      <Configure id={view.id} />
    </>
  );
}
export function ConnectorPage({ id, children }: { id: string; children: ReactNode }): ReactNode {
  return (
    <SetupDetail
      id={id}
      read={connectorApi.get}
      waiting="Checking sources…"
      preview={(view) =>
        id === "builder:pipe" ? <Build view={view} /> : <SourceList view={view} />
      }
    >
      {children}
    </SetupDetail>
  );
}
