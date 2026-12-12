// Start the app, theme and calendar reads with the renderer. Opening the app counts as
// a visit, so read it once here, only after navigating to its page.
import { useCallback, useState, type ReactNode } from "react";
import { api as dipperApi } from "../../api.ts";
import { useToast } from "../../components/toast.tsx";
import { openWithDraft } from "../../drafts/open.ts";
import { Opening } from "../../states/opening.tsx";
import type { PageApi, Reopen } from "./opened-app.tsx";

interface AppPageProps {
  readonly id: string;
  readonly api?: PageApi;
}

export function AppPage({ id, api = dipperApi }: AppPageProps): ReactNode {
  // Restoring an archived app, and publishing or discarding a draft, open it afresh.
  const [opened, setOpened] = useState(0);
  // The toast sits outside the opened page, so it stays while the page opens again.
  const [toast, showToast] = useToast();
  const reopen = useCallback<Reopen>(
    (said) => {
      setOpened((count) => count + 1);
      if (said !== undefined) {
        showToast(said.text, said.ms === undefined ? { success: true } : { ms: said.ms });
      }
    },
    [showToast],
  );
  return (
    <>
      <OpenedPage key={`${id}:${String(opened)}`} id={id} api={api} reopen={reopen} />
      {toast}
    </>
  );
}

type OpenedPageProps = Required<AppPageProps> & { reopen: Reopen };

function OpenedPage({ id, api, reopen }: OpenedPageProps) {
  const open = useCallback(
    async () => Promise.all([openWithDraft(api, id), import("./opened-app.tsx")]),
    [api, id],
  );
  return (
    <Opening api={api} open={open}>
      {([opened, { OpenedApp }], setting) => (
        <OpenedApp opened={opened} id={id} api={api} reopen={reopen} setting={setting} />
      )}
    </Opening>
  );
}
