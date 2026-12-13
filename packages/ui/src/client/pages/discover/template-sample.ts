export interface Sample {
  label: string;
  values: string[];
  rows: string[][];
  columns: [string, string, string];
  series: number[];
}
const money = (value: number) =>
  value.toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 });
const count = (value: number) => value.toLocaleString("en-US");

// Illustrative data is local to this preview. Only the period and template ID reach Apps.
export function sampleFor(id: string, days: number): Sample {
  const series = Array.from({ length: days }, (_, day) =>
    Math.round(37 + day * 0.48 + 4 * Math.sin(day * 0.6) + 3 * Math.cos(day * 2.1)),
  );
  const units = series.reduce((a, b) => a + b, 0);
  const pace = Math.ceil(units / days);
  if (id === "template:cover") {
    return cover(series, units, pace);
  }
  if (id === "template:repeat") {
    return repeatBuyers(series, units);
  }
  const trading = id === "template:trading";
  const avg = 58 + Math.floor(days / 10);
  const amounts = trading
    ? [money(units * avg), count(units), money(avg)]
    : [count(units), count(7 * days), count(3 * days), count(pace)];
  const first = Math.round(units * 0.7);
  return {
    label: trading ? "Net revenue" : "Count",
    series: trading ? series.map((n) => n * avg) : series,
    values: amounts,
    columns: trading ? ["Channel", "Orders", "Total"] : ["Group", "Count", "Total"],
    rows: [first, units - first].map((n, i) => [
      trading ? (i === 0 ? "Online" : "In store") : i === 0 ? "A" : "B",
      count(n),
      trading ? money(n * avg) : count(n * 2),
    ]),
  };
}

function cover(series: number[], units: number, pace: number): Sample {
  const days = series.length;
  // Start with enough units to end on 895 after one mid-period delivery.
  const inventory = 895;
  const delivery = 9 * pace;
  let onHand = inventory + units - delivery;
  return {
    label: "Days of stock",
    series: series.map((sold, day) => {
      if (day === Math.floor(days / 2)) {
        onHand += delivery;
      }
      onHand -= sold;
      return Math.floor(onHand / pace);
    }),
    columns: ["Product", "Units", "Cover"],
    values: [`${String(Math.floor(inventory / pace))} days`, count(inventory), count(pace)],
    rows: [
      ["Throw", "270", `${String(Math.floor(270 / (pace * 0.6)))} days`],
      ["Cushion", "625", `${String(Math.floor(625 / (pace * 0.4)))} days`],
    ],
  };
}

function repeatBuyers(series: number[], units: number): Sample {
  const days = series.length;
  const returned = series.map((n, day) =>
    Math.round(n * (0.12 + days / 500) + 1.5 * Math.cos(day * 0.72)),
  );
  const repeats = returned.reduce((a, b) => a + b, 0);
  return {
    label: "Repeat buyers",
    series: returned,
    columns: ["Cohort", "Customers", "Returned"],
    values: [count(repeats), count(units), `${String(Math.round((100 * repeats) / units))}%`],
    rows: [
      ["First half", count(Math.floor(units / 2)), count(Math.floor(repeats / 2))],
      ["Second half", count(Math.ceil(units / 2)), count(Math.ceil(repeats / 2))],
    ],
  };
}
