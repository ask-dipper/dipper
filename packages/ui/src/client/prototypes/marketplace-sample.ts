// Shared Acme sample for the template preview and editable demo draft.
interface Dashboard {
  filter: string;
  metrics: [string, string][];
  title: string;
  columns: string[];
  rows: string[][];
  note: string;
}
export const days = [4700, 5400, 5100, 6300, 5700, 7400, 6600];
export function prior(alternate: boolean): number[] {
  return alternate
    ? [5400, 4600, 5300, 5800, 4900, 5900, 6300]
    : [4400, 5100, 4200, 5700, 5300, 6400, 5700];
}
export function dashboard(id: string, alternate: boolean): Dashboard {
  if (id === "cover") {
    return {
      filter: "Sales pace",
      metrics: [
        ["Days of cover", alternate ? "14 days" : "18 days"],
        ["Units on hand", "1,840"],
        ["Below 7 days", alternate ? "2 products" : "1 product"],
      ],
      title: "Stock by product",
      columns: ["Product", "Location", "Units left", "Sales / day", "Days left"],
      rows: [
        ["Canvas tote", "Brooklyn", "84", alternate ? "21" : "14", alternate ? "4" : "6"],
        ["Blue flask", "Brooklyn", "120", alternate ? "20" : "12", alternate ? "6" : "10"],
        ["Travel pouch", "Queens", "360", alternate ? "24" : "20", alternate ? "15" : "18"],
        ["Weekender", "Queens", "1,276", alternate ? "66" : "56", alternate ? "19" : "23"],
      ],
      note: alternate
        ? "Canvas totes and blue flasks will run out before the next delivery in 10 days."
        : "Canvas totes will run out 4 days before the next delivery.",
    };
  }
  if (id === "sales") {
    return {
      filter: "Compare with",
      metrics: [
        ["Net revenue", "$41,200"],
        ["Orders", "515"],
        ["Avg. order value", "$80"],
      ],
      title: "Net revenue by channel",
      columns: ["Channel", "This week", alternate ? "Last year" : "Last week", "Change"],
      rows: [
        [
          "Online store",
          "$32,000",
          alternate ? "$28,000" : "$27,600",
          alternate ? "+$4,000" : "+$4,400",
        ],
        ["Wholesale", "$9,200", alternate ? "$10,200" : "$9,200", alternate ? "−$1,000" : "$0"],
      ],
      note: alternate
        ? "Online sales grew $4,000 year over year, offsetting a $1,000 drop in wholesale."
        : "Online sales account for the full $4,400 increase over last week.",
    };
  }
  return {
    filter: "Second purchase",
    metrics: [
      ["First-time buyers", "1,000"],
      ["Repeat buyers", alternate ? "235" : "320"],
      ["Repeat rate", alternate ? "23.5%" : "32%"],
    ],
    title: "Customers by first purchase month",
    columns: ["First order", "New buyers", "Returned", "Repeat rate"],
    rows: [
      ["February", "250", alternate ? "50" : "70", alternate ? "20%" : "28%"],
      ["March", "250", alternate ? "60" : "80", alternate ? "24%" : "32%"],
      ["April", "250", alternate ? "70" : "90", alternate ? "28%" : "36%"],
      ["May", "250", alternate ? "55" : "80", alternate ? "22%" : "32%"],
    ],
    note: alternate
      ? "22% of May’s new customers ordered again within 60 days."
      : "32% of May’s new customers ordered again within 90 days.",
  };
}
