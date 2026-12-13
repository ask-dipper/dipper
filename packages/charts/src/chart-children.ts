import { Children, Fragment, isValidElement, type ReactElement, type ReactNode } from "react";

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
