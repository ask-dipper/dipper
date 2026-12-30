// A source’s own key fields, read when the form opens (source.key.form).
import { useCallback, type ReactNode } from "react";
import { Button } from "../../../../vendor/shadcn/button.tsx";
import { KeyEntry } from "../../../components/key-entry.tsx";
import { KeyStepsLink } from "../../../components/key-steps-link.tsx";
import type { ShowToast } from "../../../components/toast.tsx";
import { useLoad } from "../../../data/load.ts";
import { Loaded } from "../../../states/loaded.tsx";
import { Block, Shape } from "../../../states/skeleton.tsx";
import { TileError } from "../../../states/tile-states.tsx";
import type { ApiSettingsApi } from "./page-state.ts";
import { useSaving } from "./row-form.ts";

interface SourceKeyFormProps {
  readonly api: Pick<ApiSettingsApi, "getSourceKeyForm" | "setSourceKey">;
  /** Whose key it is, for a toast. */
  readonly name: string;
  readonly source: string;
  readonly connection: string | undefined;
  /** The key is kept in `file`. `here` says whether this form is still open. */
  readonly onSaved: (here: () => boolean, file: string) => Promise<void>;
  readonly toast: ShowToast;
  readonly onCancel: () => void;
}

export function SourceKeyForm(props: SourceKeyFormProps): ReactNode {
  const { api, name, source, connection, onSaved, onCancel, toast } = props;
  // A write elsewhere mustn't replace a form someone is typing in.
  const load = useLoad(
    useCallback(async () => api.getSourceKeyForm(source, connection), [api, source, connection]),
    { followWrites: false },
  );
  const { here, saving } = useSaving(name, toast);
  const cancel = (
    <Button type="button" size="sm" variant="ghost" onClick={onCancel}>
      Cancel
    </Button>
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
            {cancel}
          </Shape>
        }
        failed={({ message, retry }) => (
          <div className="flex flex-col items-start gap-2">
            <TileError message={message} onRetry={retry} heading="Couldn’t load this." />
            {cancel}
          </div>
        )}
      >
        {(form) => (
          <>
            <KeyStepsLink form={form} />
            <KeyEntry
              form={form}
              setKey={async (...sent) => saving(api.setSourceKey(...sent))}
              saved={() => void onSaved(here, form.file)}
              onCancel={onCancel}
            />
          </>
        )}
      </Loaded>
    </div>
  );
}
