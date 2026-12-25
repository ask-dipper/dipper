// Move to folder, from the app's "⋯" menu (concept/apps.md#folders): one of the folders the person
// sees, a new one, or none. A folder is only a name on each app, so naming a new one makes it.
import { useCallback, useId, useState, type ReactNode } from "react";
import { Input } from "../../vendor/shadcn/input.tsx";
import { Label } from "../../vendor/shadcn/label.tsx";
import { ActionDialog } from "../components/action-dialog.tsx";
import { useLoad } from "../data/load.ts";
import { Choice } from "../inputs/fields.tsx";
import { Problem } from "../states/problem.tsx";
import { setAhead, type DialogProps, type MenuPatch } from "./types.ts";

/** The longest folder name app.set takes. */
export const MAX_FOLDER = 120;

const NONE = "none";
const NEW = "new";
/** A folder's own value starts with this, so one named "new" isn't New folder. */
const IN = "in:";

/** The folders of the apps the person sees, A to Z, each once however its case was typed. */
function namesOf(folders: readonly (string | undefined)[]): string[] {
  const names = new Map<string, string>();
  for (const folder of folders) {
    if (folder !== undefined && !names.has(folder.toLowerCase())) {
      names.set(folder.toLowerCase(), folder);
    }
  }
  return [...names.values()].toSorted((a, b) =>
    a.localeCompare(b, "en-US", { sensitivity: "base" }),
  );
}

/** The folder picked: its name, null for none, or an empty name while a new one has none yet. */
function pickedOf(picked: string, typed: string, names: readonly string[]): string | null {
  if (picked === NONE) {
    return null;
  }
  if (picked !== NEW) {
    return picked.slice(IN.length);
  }
  const name = typed.trim();
  // A folder that is already there keeps its own spelling.
  return names.find((each) => each.toLowerCase() === name.toLowerCase()) ?? name;
}

/** Moves the app into the folder, or out of any for null. */
const into =
  (folder: string | null): MenuPatch =>
  (app) => ({ ...app, folder: folder ?? undefined });

export function FolderDialog(props: DialogProps): ReactNode {
  const { app, api, onClose, returnFocusTo } = props;
  const pickId = useId();
  const nameId = useId();
  const [picked, setPicked] = useState(app.folder === undefined ? NONE : `${IN}${app.folder}`);
  const [typed, setTyped] = useState("");
  const apps = useLoad(useCallback(async () => api.listApps(), [api]));
  // The app's own folder comes first, so its spelling is the one listed.
  const names = namesOf([
    app.folder,
    ...(apps.state === "loaded" ? apps.value.map(({ folder }) => folder) : []),
  ]);
  const next = pickedOf(picked, typed, names);
  return (
    <ActionDialog
      title={`Move ${app.title} to a folder`}
      description="Everyone who can see the app finds it there on the Apps page. A folder doesn’t change who can see the app."
      submit={{ label: "Move", busy: "Moving…" }}
      disabled={next === "" || next === (app.folder ?? null)}
      onSubmit={() => {
        setAhead(props, into(next), async () => api.setAppFolder(app.id, next));
      }}
      onClose={onClose}
      returnFocusTo={returnFocusTo}
    >
      <div className="flex flex-col gap-2">
        <Label htmlFor={pickId}>Folder</Label>
        <Choice
          id={pickId}
          label="Folder"
          className="w-80 max-w-full"
          value={picked}
          options={[
            { value: NONE, label: "No folder" },
            ...names.map((name) => ({ value: `${IN}${name}`, label: name })),
            { value: NEW, label: "New folder…" },
          ]}
          onChange={setPicked}
        />
        {apps.state === "failed" ? (
          <Problem text={apps.message} className="text-body text-destructive" />
        ) : null}
      </div>
      {picked === NEW ? (
        <div className="flex flex-col gap-2">
          <Label htmlFor={nameId}>Folder name</Label>
          <Input
            id={nameId}
            value={typed}
            maxLength={MAX_FOLDER}
            autoFocus
            placeholder="Monthly business review"
            onChange={(event) => {
              setTyped(event.target.value);
            }}
          />
        </div>
      ) : null}
    </ActionDialog>
  );
}
