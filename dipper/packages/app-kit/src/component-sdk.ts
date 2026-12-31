// @dipper/component-sdk: what a custom component's code imports from Dipper
// (concept/custom-components.md#what-the-code-receives).
export { dipper } from "./dipper.ts";
export type { Dipper, FunctionResult, SavedRecord, Viewer } from "./dipper.ts";
export { holdReady, offerDownload, setInput } from "./frame.ts";
export type {
  Cell,
  Column,
  ComponentProps,
  Dataset,
  Dates,
  Format,
  NumberStyle,
  OfferedDownload,
  OptionValue,
  Row,
} from "./types.ts";
