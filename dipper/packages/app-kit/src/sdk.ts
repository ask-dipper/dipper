// @dipper/sdk: what custom code imports from Dipper, whether it draws a card or a whole app
// (concept/custom-code.md#dippers-own-modules).
export { dipper } from "./dipper.ts";
export type {
  DatasetAnswer,
  Dipper,
  FunctionResult,
  QueryAnswer,
  SavedRecord,
  Viewer,
} from "./dipper.ts";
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
