import {
  Children,
  type ComponentType,
  Fragment,
  isValidElement,
  type ReactElement,
  type ReactNode,
} from "react";

/** Charts read the same marks whether listed directly or grouped in fragments. */
export function forEachChartChild(
  children: ReactNode,
  callback: (child: ReactElement, index: number) => void,
): void {
  let index = 0;
  const visit = (nodes: ReactNode): void => {
    Children.forEach(nodes, (child) => {
      if (!isValidElement<{ children?: ReactNode }>(child)) {
        return;
      }
      if (child.type === Fragment) {
        visit(child.props.children);
        return;
      }
      callback(child, index);
      index += 1;
    });
  };
  visit(children);
}

/** Only the requested marks count as series. An area fill or overlaid line can use the same data key. */
export function seriesProps<Props extends { readonly dataKey: string }>(
  children: ReactNode,
  mark: ComponentType<Props>,
): Props[] {
  const series: Props[] = [];
  forEachChartChild(children, (child) => {
    if (child.type === mark && isValidElement<Props>(child) && child.props.dataKey !== "") {
      series.push(child.props);
    }
  });
  return series;
}
