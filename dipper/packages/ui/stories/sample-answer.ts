// An answer the chat shows: one number, with no "as of" time. Made-up Acme data.
import type { ShownAnswer } from "@dipper/agent/browser";

const CUSTOMERS = "customers.new_count";

export const NEW_CUSTOMERS: ShownAnswer = {
  line: "New customers, last week",
  app: {
    id: "answer",
    title: "New customers, last week",
    datasets: { answer: { limit: 500, measures: [CUSTOMERS] } },
    layout: {
      fill: {
        type: "kpi",
        id: "answer",
        dataset: "answer",
        field: CUSTOMERS,
        title: "New customers",
      },
    },
  },
  result: {
    columns: [{ name: CUSTOMERS, title: "New customers", type: "number", aggType: "sum" }],
    current: { dates: null, rows: [{ [CUSTOMERS]: 21_824 }], truncated: false },
    comparison: null,
    note: null,
  },
  asOf: null,
};
