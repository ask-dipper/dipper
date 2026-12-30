// What a spreadsheet's tabs say, at each level.
import { wording } from "@dipper/wording";

const COPY_STAYS =
  "These values will stay in the workbook when the data tab updates. Anyone who can open this workbook can see the copy.";
const COPY_STAYS_TECHNICAL =
  "These values will stay in the workbook when the warehouse tab refreshes. Anyone who can open this workbook can see the copy.";

export const WORKBOOK = wording({
  addData: { text: { plain: "Company data", technical: "Warehouse data" } },
  needsChat: {
    text: { plain: "Company data needs AI chat.", technical: "Warehouse data needs AI chat." },
  },
  describeData: {
    text: {
      plain: "Tell Ask Dipper what data you want",
      data: "Describe a dataset in Ask Dipper",
    },
  },
  source: { text: { plain: "Where this data comes from", technical: "Warehouse source" } },
  company: { text: { plain: "Company data", technical: "Warehouse" } },
  flat: { text: { plain: "One row each", data: "Flat table" } },
  monthly: { text: { plain: "By month", data: "Monthly pivot" } },
  refresh: { text: { plain: "Update the data", technical: "Refresh warehouse data" } },
  reviewRefresh: { text: { plain: "Check this update", technical: "Review warehouse refresh" } },
  copyStays: {
    critical: true,
    text: {
      plain: COPY_STAYS,
      data: COPY_STAYS,
      technical: COPY_STAYS_TECHNICAL,
      engineer: COPY_STAYS_TECHNICAL,
    },
  },
});
