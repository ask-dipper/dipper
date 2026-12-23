// A metric's icon (concept/metrics.md, "Icons"): any Lucide icon, by its name in the Cube model,
// or the default chart line for a metric without one or with a name Lucide doesn't have.
//
// Lucide's list of every icon is 135 KB, so it loads only when a metric names an icon other than
// the default (named-icon.tsx), and then each icon's own small file loads when first drawn. The
// chart line shows meanwhile.
import { DEFAULT_METRIC_ICON } from "@dipper/core/browser";
import { ChartLineIcon } from "lucide-react";
import { lazy, Suspense, type JSX, type ReactNode } from "react";

const NamedIcon = lazy(async () => ({ default: (await import("./named-icon.tsx")).NamedIcon }));

/** The default icon, which fills the box MetricIcon gives it. */
function DefaultMetricIcon(): JSX.Element {
  return <ChartLineIcon className="size-full" data-icon={DEFAULT_METRIC_ICON} />;
}

interface ModelIconProps {
  /** A Lucide icon's name, such as "circle-dollar-sign". */
  readonly name: string;
  /** The icon's size and color, such as "size-4 text-fg-3". */
  readonly className?: string;
}

interface AnyIconProps extends ModelIconProps {
  /** The icon drawn for the default's name, for a name Lucide doesn't have, and while one loads. */
  readonly standIn: { readonly name: string; readonly Icon: () => JSX.Element };
}

/** An icon the Cube model names, of a metric or a cube (cube-icon.tsx). */
export function ModelIcon({ name, className = "size-4", standIn }: AnyIconProps): ReactNode {
  const { Icon } = standIn;
  return (
    <span aria-hidden className={`inline-flex shrink-0 ${className}`}>
      {name === standIn.name ? (
        <Icon />
      ) : (
        <Suspense fallback={<Icon />}>
          <NamedIcon name={name} fallback={Icon} />
        </Suspense>
      )}
    </span>
  );
}

const CHART_LINE = { name: DEFAULT_METRIC_ICON, Icon: DefaultMetricIcon };

export function MetricIcon(props: ModelIconProps): ReactNode {
  return <ModelIcon {...props} standIn={CHART_LINE} />;
}
