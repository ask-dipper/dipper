// Any Lucide icon by name, which metric-icon.tsx loads on its own since Lucide's list of every
// icon is large. Each icon's drawing is a separate small file, fetched when first shown.
import { DynamicIcon, iconNames } from "lucide-react/dynamic";
import type { JSX, ReactNode } from "react";

interface NamedIconProps {
  readonly name: string;
  /** What to draw for a name Lucide doesn't have, and while an icon loads. */
  readonly fallback: () => JSX.Element;
}

export function NamedIcon({ name, fallback: Fallback }: NamedIconProps): ReactNode {
  const known = iconNames.find((icon) => icon === name);
  return known === undefined ? (
    <Fallback />
  ) : (
    <DynamicIcon name={known} className="size-full" data-icon={known} fallback={Fallback} />
  );
}
