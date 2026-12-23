// A connection's own key fields, read when the form opens (source.key.form).
import { useCallback, type ReactNode } from "react";
import { KeyEntry } from "../../../components/key-entry.tsx";
import { useLoad } from "../../../data/load.ts";
import { Loaded } from "../../../states/loaded.tsx";
import { Block, Shape } from "../../../states/skeleton.tsx";
import type { ApiSettingsApi } from "./page-state.ts";

interface ConnectionKeyFormProps {
  readonly api: Pick<ApiSettingsApi, "getSourceKeyForm" | "setSourceKey">;
  readonly source: string;
  readonly connection: string | undefined;
  readonly onSaved: () => Promise<void>;
  readonly onCancel: () => void;
}

export function ConnectionKeyForm(props: ConnectionKeyFormProps): ReactNode {
  const { api, source, connection, onSaved, onCancel } = props;
  // A write elsewhere mustn't replace a form someone is typing in.
  const load = useLoad(
    useCallback(async () => api.getSourceKeyForm(source, connection), [api, source, connection]),
    { followWrites: false },
  );
  return (
    <div className="max-w-xl animate-row-in motion-reduce:animate-none">
      <Loaded
        load={load}
        skeleton={
          <Shape className="flex flex-col gap-3">
            <Block className="h-4 w-28" />
            <Block className="h-9 w-full" />
            <Block className="h-9 w-full" />
          </Shape>
        }
      >
        {(form) => (
          <KeyEntry
            form={form}
            setKey={api.setSourceKey}
            saved={() => void onSaved()}
            onCancel={onCancel}
          />
        )}
      </Loaded>
    </div>
  );
}
