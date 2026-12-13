import type { ConnectorSource } from "@dipper/core/browser";
import { KeyRound } from "lucide-react";
import { useCallback, useState, type ReactNode } from "react";
import { Button } from "../../../vendor/shadcn/button.tsx";
import { Input } from "../../../vendor/shadcn/input.tsx";
import { KeyFormCard } from "../../chat/key-form.tsx";
import { api } from "../../api.ts";
import { reportWrote } from "../../data/change-signal.ts";
import { useLoad } from "../../data/load.ts";
import { Problem } from "../../states/problem.tsx";
import { connectorApi, type SourceKey } from "./connector-api.ts";

function OpenForm({ source, connection }: SourceKey) {
  const load = useLoad(
    useCallback(
      async (signal: AbortSignal) => {
        const session = await api.session();
        if (!session.signedIn || session.picked) {
          return undefined;
        }
        return connectorApi.form(
          connection === undefined ? { source } : { source, connection },
          signal,
        );
      },
      [source, connection],
    ),
  );
  if (load.state === "loading") {
    return <p role="status">Opening secure form…</p>;
  }
  if (load.state === "failed") {
    return <Problem text={load.message} />;
  }
  if (!load.value) {
    return <p className="text-sm text-fg-2">Sign in as yourself to save a source key.</p>;
  }
  return (
    <KeyFormCard
      form={load.value}
      setKey={async (name, values, confirmed, account) => {
        const result = await api.setSourceKey(name, values, confirmed, account);
        reportWrote();
        return result;
      }}
    />
  );
}

function formInput(source: string, connection: string): SourceKey {
  return connection === "" ? { source } : { source, connection };
}

/** The existing secure form sends the values to source.key.set. Neither chat nor Discover receives a copy. */
export function AddKey({
  row,
}: {
  row: Pick<ConnectorSource, "source" | "connection" | "named" | "form" | "key">;
}): ReactNode {
  const [open, set] = useState(false);
  const [account, setAccount] = useState(row.connection ?? "");
  if (row.key !== "Missing") {
    return null;
  }
  if (!row.form) {
    return (
      <p className="text-xs text-fg-2">
        There’s no key form for this source. Contact your Pipelines operator.
      </p>
    );
  }
  const named = row.named && row.connection === undefined;
  const ready = !named || /^[a-z][a-z0-9_]*$/u.test(account);
  const key = formInput(row.source, account);
  return (
    <div className="grid min-w-0 justify-items-start gap-3">
      {named && (
        <label className="grid gap-1 text-sm">
          Connection name
          <Input
            disabled={open}
            value={account}
            onChange={(e) => {
              setAccount(e.target.value);
            }}
            placeholder="vendor"
          />
        </label>
      )}
      {open && <OpenForm {...key} />}
      <Button
        size="sm"
        variant={open ? "ghost" : "outline"}
        disabled={!ready}
        onClick={() => {
          set(!open);
        }}
      >
        <KeyRound />
        {open ? "Close form" : "Add key"}
      </Button>
    </div>
  );
}
