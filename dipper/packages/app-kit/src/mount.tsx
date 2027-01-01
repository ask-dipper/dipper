// Draws a custom component in its frame: gives the code its props, measures its body, and tells
// the page when it has painted or thrown (concept/custom-components.md).
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ComponentType,
  type ReactNode,
} from "react";
import { formatCell, formatNumber, formatTick } from "@dipper/contracts";
import { frameHolds, latestProps, markPainted, subscribe } from "./frame.ts";
import { seriesColors } from "./series-colors.ts";
import { Guard, start } from "./start.tsx";
import type { ComponentProps, Format, HostProps, NumberStyle } from "./types.ts";

const numberFormat = (style: NumberStyle | undefined) =>
  style === undefined || Object.keys(style).length === 0 ? undefined : style;

const format: Format = Object.assign(
  (...[value, column, style]: Parameters<Format>): string => {
    if (value === undefined || value === null) {
      return "–";
    }
    if (column === undefined) {
      return typeof value === "number" ? formatNumber(value, undefined, style) : String(value);
    }
    return formatCell(value, column, numberFormat(style));
  },
  {
    number: (value: number, style?: NumberStyle) => formatNumber(value, undefined, style),
    tick: (value: number, column?: { readonly format?: string | undefined }) =>
      formatTick(value, column?.format),
  },
);

function useSize(): [(box: HTMLDivElement | null) => void, ComponentProps["size"] | undefined] {
  const [size, setSize] = useState<ComponentProps["size"]>();
  const observer = useRef<ResizeObserver>(undefined);
  const ref = useMemo(
    () => (box: HTMLDivElement | null) => {
      observer.current?.disconnect();
      if (box === null) {
        return;
      }
      const measure = (): void => {
        setSize({ width: box.clientWidth, height: box.clientHeight });
      };
      measure();
      observer.current = new ResizeObserver(measure);
      observer.current.observe(box);
    },
    [],
  );
  return [ref, size];
}

function Drawn({
  body: Body,
  sent,
  size,
}: {
  readonly body: ComponentType<ComponentProps>;
  readonly sent: HostProps;
  readonly size: ComponentProps["size"];
}): ReactNode {
  const { data, datasets, inputs, defaults, loading, options, colors } = sent;
  const seriesColor = useMemo(() => seriesColors(colors), [colors]);
  useEffect(() => markPainted(sent.seq), [sent]);
  return (
    <Body
      data={data ?? undefined}
      datasets={datasets}
      inputs={inputs}
      defaults={defaults}
      loading={loading}
      options={options}
      size={size}
      format={format}
      seriesColor={seriesColor}
    />
  );
}

function Host({ body }: { readonly body: ComponentType<ComponentProps> }): ReactNode {
  const sent = useSyncExternalStore(subscribe, latestProps);
  const [ref, size] = useSize();
  return (
    <div ref={ref} style={{ position: "relative", height: "100vh", overflow: "auto" }}>
      {sent === undefined || size === undefined ? null : (
        <Guard>
          <Drawn body={body} sent={sent} size={size} />
        </Guard>
      )}
    </div>
  );
}

// Here, so it runs before the code that the compiler's entry imports next.
frameHolds("component");

/** Draws the component the code exports. */
export function mount(body: unknown): void {
  start(body, (Body: ComponentType<ComponentProps>) => <Host body={Body} />);
}
