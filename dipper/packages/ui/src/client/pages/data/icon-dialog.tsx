// A cube's icon (concept/metrics.md, "Changing a cube"): picked from the icons apps and metrics
// use, by anyone who can open the Data page. Saving runs cube.change, which commits it to the
// Cube model at once.
import type { ListedCube } from "@dipper/core/browser";
import { useState, type ReactNode } from "react";
import type { Api } from "../../api.ts";
import { CubeIcon } from "../../components/cube-icon.tsx";
import { ActionDialog } from "../../components/action-dialog.tsx";
import { Icons } from "../../components/icon-picker.tsx";
import { IconTile } from "./browse-card.tsx";

/** The command the dialog runs. Tests and stories pass their own. */
type IconApi = Pick<Api, "setCubeIcon">;

/** A cube's icon in a soft square. */
export function CubeTile({ name }: { name: string }): ReactNode {
  return (
    <IconTile>
      <CubeIcon name={name} className="size-[18px]" />
    </IconTile>
  );
}

interface CubeIconDialogProps {
  readonly cube: ListedCube;
  readonly api: IconApi;
  /** Told the icon that was saved, before the dialog closes. */
  readonly onSaved: (icon: string) => void;
  readonly onClose: () => void;
}

export function CubeIconDialog({ cube, api, onSaved, onClose }: CubeIconDialogProps): ReactNode {
  const [icon, setIcon] = useState(cube.icon);
  return (
    <ActionDialog
      title={`Icon for ${cube.title}`}
      description="How the cube looks on the Data page, for everyone who can see it."
      submit={{ label: "Save", busy: "Saving…" }}
      disabled={icon === cube.icon}
      onSubmit={async () => {
        onSaved(await api.setCubeIcon(cube.name, icon));
      }}
      onClose={onClose}
    >
      <div className="flex items-center gap-3">
        <CubeTile name={icon} />
        <p className="text-body text-fg-2">{cube.title}</p>
      </div>
      <Icons
        icon={icon}
        onPick={(picked) => {
          setIcon(picked);
        }}
      />
    </ActionDialog>
  );
}
