// Draws a custom component in its frame: gives the code its props, measures its body, and tells
// the page when it has painted or thrown (concept/custom-components.md).
import {
  Component,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ComponentType,
  type ReactNode,
} from "react";
import { createRoot } from "react-dom/client";
import { formatCell, formatNumber, formatTick } from "@dipper/contracts";
import { connect, latestProps, markPainted, reportError, subscribe } from "./frame.ts";
import { loaded } from "./loading.ts";
import { plainError } from "./plain-errors.ts";
import { seriesColors } from "./series-colors.ts";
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

/** A crash in the code shows on its card, which the page draws. */
class Guard extends Component<{ readonly children: ReactNode }, { readonly failed: boolean }> {
  override state = { failed: false };
  static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true };
  }
  override componentDidCatch(error: unknown): void {
    reportError(plainError(error));
  }
  override render(): ReactNode {
    return this.state.failed ? null : this.props.children;
  }
}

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

const WRAPPERS: readonly unknown[] = ["react.memo", "react.forward_ref", "react.lazy"].map((name) =>
  Symbol.for(name),
);

/** A function or class, or what memo, forwardRef, or lazy makes of one. */
function isComponent(value: unknown): value is ComponentType<ComponentProps> {
  return (
    typeof value === "function" ||
    (typeof value === "object" &&
      value !== null &&
      "$$typeof" in value &&
      WRAPPERS.includes(value.$$typeof))
  );
}

/** Draws the component the code exports. */
export function mount(body: unknown): void {
  const root = document.getElementById("root");
  if (root === null) {
    return;
  }
  loaded();
  connect();
  if (isComponent(body)) {
    createRoot(root).render(<Host body={body} />);
  } else {
    reportError(
      "The code's default export isn't a React component. Export a function that draws the card.",
    );
  }
}
