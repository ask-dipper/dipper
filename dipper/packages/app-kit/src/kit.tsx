// @dipper/kit: the pieces most custom code needs, drawn as Dipper draws them
// (concept/custom-components.md#the-look). Every color, radius, and font is a token, so they follow
// the person's light or dark mode and accent.
export { BarChart, LineChart } from "./kit/charts.tsx";
export type { ChartProps } from "./kit/chart-props.ts";
export { resolveColor, textOn, useDarkMode } from "./kit/color.ts";
export {
  ChangeNumber,
  EmptyState,
  Legend,
  Tooltip,
  type Series,
  type TooltipRow,
} from "./kit/pieces.tsx";
export { Slider, type SliderProps } from "./kit/slider.tsx";
