// Editable values for the large selection example in the Display story.
import type { SheetState } from "./ranges.ts";

const data = [
  ["Operating metrics", "Jan 2027", "Feb 2027", "Mar 2027"],
  ["Net revenue", "$987,000", "$1,026,480", "$1,088,069"],
  ["Gross margin", "62%", "63%", "64%"],
  ["Orders", "8,400", "8,554", "8,921"],
  ["Average order value", "$117.50", "$120", "$121.97"],
  ["New customers", "5,380", "5,517", "5,708"],
  ["Repeat customers", "2,025", "1,980", "2,264"],
  ["Sessions", "280,000", "310,500", "326,450"],
  ["Conversion rate", "3%", "2.76%", "2.73%"],
  ["Units per order", "1.67", "1.69", "1.58"],
  ["Refund rate", "3.5%", "2.8%", "2.3%"],
  ["Discounts", "$58,700", "$32,000", "$44,600"],
  ["Freight cost", "$32,100", "$34,890", "$37,620"],
  ["Marketing spend", "$200,000", "$210,000", "$225,000"],
  ["Acquisition cost", "$37.17", "$38.06", "$39.42"],
  ["Email subscribers", "62,280", "63,850", "67,300"],
  ["Email open rate", "39%", "42%", "38%"],
  ["Impressions", "4,250,500", "4,314,700", "4,432,000"],
  ["Paid clicks", "115,458", "122,800", "141,056"],
  ["Cost per click", "$1.12", "$1.03", "$1.04"],
  ["Organic sessions", "120,000", "137,500", "131,000"],
  ["Inventory value", "$543,200", "$669,750", "$521,400"],
  ["Stockouts", "6", "4", "2"],
  ["On-time deliveries", "92%", "95%", "98%"],
  ["Support cases", "392", "425", "438"],
  ["Satisfaction", "91%", "90%", "94%"],
];

export const scorecard: SheetState = {
  name: "Scorecard",
  ranges: [],
  notes: Object.fromEntries(
    data.flatMap((row, index) =>
      row.map((text, col) => [String.fromCharCode(65 + col) + String(index + 1), text]),
    ),
  ),
  formats: { A1: { bold: true }, B1: { bold: true }, C1: { bold: true }, D1: { bold: true } },
};
