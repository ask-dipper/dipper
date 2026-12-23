// A cube's icon (concept/metrics.md, "Changing a cube"): any Lucide icon, by its name in the Cube
// model, or the default box for a cube without one or with a name Lucide doesn't have.
import { DEFAULT_CUBE_ICON } from "@dipper/core/browser";
import { BoxIcon } from "lucide-react";
import type { JSX, ReactNode } from "react";
import { ModelIcon } from "./metric-icon.tsx";

function DefaultCubeIcon(): JSX.Element {
  return <BoxIcon className="size-full" data-icon={DEFAULT_CUBE_ICON} />;
}

const BOX = { name: DEFAULT_CUBE_ICON, Icon: DefaultCubeIcon };

interface CubeIconProps {
  /** A Lucide icon's name, such as "shopping-cart". */
  readonly name: string;
  /** The icon's size and color, such as "size-4 text-fg-3". */
  readonly className?: string;
}

export function CubeIcon(props: CubeIconProps): ReactNode {
  return <ModelIcon {...props} standIn={BOX} />;
}
