import type { NoteInput } from "@dipper/core/browser";

interface Example extends NoteInput {
  check?: {
    command: "note.verify" | "note.dispute";
    daysAgo: number;
    evidence: string;
  };
}

export const notes: Example[] = [
  {
    home: "app:weekly-sales",
    type: "Checklist",
    title: "Before a web promotion",
    body: "1. Select **web** and the last complete week in Weekly sales. Match Orders to the Actuals tab in Promotion plan.\n2. Check the event calendar. If a sale ran that week, flag the unusually busy baseline before projecting another lift.\n3. Compare the 10% plan with a 25% upside case.",
    inclusion: "Always include",
    days: 30,
    onChange: false,
  },
  {
    home: "app:promotion-plan",
    type: "Decision",
    title: "When to book extra packing help",
    body: "Store teams handle POS purchases, so only **web orders** count toward packing demand. Use orders rather than revenue: a higher basket value alone does not mean more parcels.\n\nFor this scenario, assume the regular team can pack 15% more than last week. If **Orders over capacity** is positive, confirm the gap with Operations before booking help. Recheck capacity when the shift roster changes.",
    inclusion: "Always include",
    days: 30,
    onChange: false,
  },
  {
    home: "hub:sales",
    type: "Convention",
    title: "Which week goes in the trading report?",
    body: "On Mondays, compare the last complete Monday–Sunday week with the week before. Show the same week last year alongside it for seasonal launches. Keep the current partial week separate.",
    inclusion: "Always include",
    days: 90,
    onChange: false,
    check: {
      command: "note.verify",
      daysAgo: 6,
      evidence:
        "Maya confirmed the Monday reporting convention against Acme’s calendar and Weekly review skill.",
    },
  },
  {
    home: "dataset:paid-acquisition:by_platform",
    type: "Reference",
    title: "Why platform revenue differs from store sales",
    body: "Meta, Google and TikTok each report their own conversion value. Two platforms can claim the same order. Use this table to compare spend and return within a platform, not to reconstruct store sales. For store revenue, open Weekly sales.",
    inclusion: "Always include",
    days: 90,
    onChange: true,
    check: {
      command: "note.verify",
      daysAgo: 3,
      evidence:
        "Checked the By platform dataset: it groups paid_ads.attributed_revenue by advertising platform, not by unique Shopify order.",
    },
  },
  {
    home: "app:inventory-health",
    type: "Decision",
    title: "Can the pop-up release stock for web orders?",
    body: "The SoHo team reserved the last six units of each size for walk-ins during launch week. Before moving any stock to the warehouse, ask the store lead whether the reserve still applies.",
    inclusion: "Reference",
    days: 7,
    onChange: false,
    check: {
      command: "note.verify",
      daysAgo: 12,
      evidence:
        "The SoHo launch rota confirmed the six-unit reserve for opening week only. The store lead planned to reassess it after the first weekend.",
    },
  },
  {
    home: "component:returns-exchanges:ret_rate",
    type: "Observation",
    title: "Are more shoppers choosing exchanges?",
    body: "The holiday recap attributed the rise in retention rate to more shoppers choosing exchanges. Compare exchange counts with the number of returns before repeating that conclusion.",
    inclusion: "Reference",
    days: 30,
    onChange: true,
    check: {
      command: "note.dispute",
      daysAgo: 2,
      evidence:
        "The card measures retained value, not shoppers. Store credit and upsells also count. A single high-value exchange can move the rate without any increase in exchange count.",
    },
  },
  {
    home: "app:margins",
    type: "Instruction",
    title: "Check cost coverage before quoting margin",
    body: "Compare sales with a known cost against total sales for the same dates. If a new product is missing cost data, flag the gap for Finance rather than assuming the product cost nothing.",
    inclusion: "Always include",
    days: 30,
    onChange: true,
    check: {
      command: "note.verify",
      daysAgo: 8,
      evidence:
        "Finance checked that daily gross margin subtracts cost of goods from net sales with cost, not from all sales.",
    },
  },
  {
    home: "standalone",
    type: "Note",
    title: "Gift wrap at the Brooklyn flagship",
    body: "The holiday trial put a gift-wrap desk beside the pickup counter. Ask the store manager whether the desk is still staffed before including it in pickup emails.",
    inclusion: "Reference",
    days: 30,
    onChange: false,
    check: {
      command: "note.verify",
      daysAgo: 46,
      evidence:
        "Brooklyn’s holiday staffing sheet listed one gift-wrap shift each afternoon during the trial.",
    },
  },
  {
    home: "personal",
    type: "Preference",
    title: "How I read a weekly recap",
    body: "Start with the biggest change in dollars. Show the percentage beside it, then give me one question to take to Monday’s meeting.",
    inclusion: "Always include",
    days: 180,
    onChange: false,
    check: {
      command: "note.verify",
      daysAgo: 1,
      evidence: "Maya chose this format after comparing two versions of the weekly recap.",
    },
  },
  {
    home: "hub:marketing",
    type: "Convention",
    title: "How we compare campaign weeks",
    body: "Use the same complete weeks in Paid acquisition and Storefront funnel. The platform filter narrows ad reporting, not the store’s sessions. Label the two audiences separately in a campaign recap.",
    inclusion: "Always include",
    days: 90,
    onChange: false,
    check: {
      command: "note.verify",
      daysAgo: 5,
      evidence: "Priya checked both dashboards. Only Paid acquisition offers a platform filter.",
    },
  },
  {
    home: "hub:retention",
    type: "Checklist",
    title: "What to bring to the returns meeting",
    body: "1. Pick the return outcome that changed most.\n2. Compare first-time and repeat buyers.\n3. Check whether the replacement sizes are available before recommending exchanges.",
    inclusion: "Reference",
    days: 30,
    onChange: false,
  },
  {
    home: "app:executive-overview",
    type: "Decision",
    title: "When a revenue win needs a second look",
    body: "If net revenue rises but contribution falls, bring the change in ad spend and the cost coverage check to the trading meeting. We chose contribution over revenue alone because a paid launch can grow sales while leaving less to pay overhead.",
    inclusion: "Always include",
    days: 90,
    onChange: false,
    check: {
      command: "note.verify",
      daysAgo: 11,
      evidence:
        "Finance confirmed the trading agenda. The overview deducts paid spend from gross profit on costed items.",
    },
  },
  {
    home: "app:products",
    type: "Observation",
    title: "Could a bestseller be hiding a size shortage?",
    body: "The buying team noticed that a strong jacket launch can leave only the least popular sizes on the rack. Compare available units by size and location before recommending a reorder of the entire line.",
    inclusion: "Reference",
    days: 30,
    onChange: false,
  },
  {
    home: "app:customer-retention",
    type: "Convention",
    title: "What we mean by a repeat order",
    body: "A shopper who buys three times can account for two repeat orders. In a board update, use “repeat orders” for the order chart and reserve “returning shoppers” for a count of people.",
    inclusion: "Always include",
    days: 90,
    onChange: false,
    check: {
      command: "note.verify",
      daysAgo: 13,
      evidence:
        "Checked the monthly chart: it counts orders grouped by customer type, not distinct shoppers.",
    },
  },
  {
    home: "app:storefront-funnel",
    type: "Checklist",
    title: "Before reporting a checkout problem",
    body: "1. Compare sessions, cart additions and checkout starts over the same dates.\n2. Look for a shift toward mobile traffic.\n3. Try the checkout on the affected device before describing a technical fault.",
    inclusion: "Reference",
    days: 30,
    onChange: false,
    check: {
      command: "note.verify",
      daysAgo: 4,
      evidence: "The web team walked through the launch checklist on desktop and mobile.",
    },
  },
  {
    home: "app:paid-acquisition",
    type: "Decision",
    title: "Pause the holiday gift guide ads?",
    body: "Marketing kept the gift guide running while the last print mailers arrived. The exception was for that mailing only. Check the delivery calendar and remaining budget before extending it.",
    inclusion: "Reference",
    days: 7,
    onChange: false,
    check: {
      command: "note.verify",
      daysAgo: 18,
      evidence: "The media plan allowed one extra week after the final mail drop.",
    },
  },
  {
    home: "component:weekly-sales:aov",
    type: "Reference",
    title: "Why last week’s average order value moved",
    body: "A later refund changes the value of the original order. The net revenue chart records the refund when it was processed. A screenshot from Monday can therefore show a different average for the same week.",
    inclusion: "Always include",
    days: 90,
    onChange: true,
    check: {
      command: "note.verify",
      daysAgo: 2,
      evidence: "Compared the order value definition with the refund timing in Weekly sales.",
    },
  },
  {
    home: "component:products:top_products",
    type: "Reference",
    title: "Why the ten rows don’t add up to the total",
    body: "The table ranks ten products by net revenue. Its total covers all products with a product name. Shipping has no product, so this total also differs from store revenue.",
    inclusion: "Reference",
    days: 90,
    onChange: true,
    check: {
      command: "note.verify",
      daysAgo: 7,
      evidence:
        "Checked the product filter, ten-row limit and all-products total in Product performance.",
    },
  },
  {
    home: "component:inventory-health:reorder_table",
    type: "Instruction",
    title: "Check incoming units before ordering more",
    body: "Read each row as one SKU at one location. If stock is low, confirm the arrival date of incoming units first. The table shows the 15 fastest movers by units sold in 30 days, so a missing SKU can still be out of stock.",
    inclusion: "Always include",
    days: 30,
    onChange: true,
    check: {
      command: "note.verify",
      daysAgo: 3,
      evidence:
        "Checked the location breakdown, sales ranking and incoming units column in the reorder list.",
    },
  },
  {
    home: "component:executive-overview:mer",
    type: "Observation",
    title: "Did the new ads improve efficiency?",
    body: "The launch recap credited the new creative for a higher marketing efficiency ratio. Compare store sales and unpaid traffic before using that claim in the next budget request.",
    inclusion: "Reference",
    days: 30,
    onChange: true,
    check: {
      command: "note.dispute",
      daysAgo: 6,
      evidence:
        "The ratio uses all Shopify net revenue. A strong weekend in the stores can raise it even if the ads perform no better.",
    },
  },
  {
    home: "component:storefront-funnel:devices_table",
    type: "Observation",
    title: "Is the mobile checkout slower?",
    body: "Support heard that phone shoppers took longer to pay after the redesign. Check timed checkout sessions on comparable devices before prioritising another redesign.",
    inclusion: "Reference",
    days: 30,
    onChange: true,
    check: {
      command: "note.dispute",
      daysAgo: 4,
      evidence:
        "The device table shows sessions and conversion rate. Neither measures how long checkout took.",
    },
  },
  {
    home: "dataset:customer-retention:cohorts_channel",
    type: "Reference",
    title: "Why first channel stays the same when dates change",
    body: "Known customers by first channel looks at the full customer base. Use Monthly orders by customer type to see activity during the selected period.",
    inclusion: "Always include",
    days: 90,
    onChange: true,
    check: {
      command: "note.verify",
      daysAgo: 8,
      evidence:
        "The first-channel dataset groups customers by their first order channel and has no date filter.",
    },
  },
  {
    home: "dataset:returns-exchanges:monthly_value",
    type: "Convention",
    title: "Which month owns a return?",
    body: "For the monthly returns meeting, use the month the return was opened. A December gift returned in January belongs in January here. For a promotion recap, trace it back to the original order instead.",
    inclusion: "Reference",
    days: 90,
    onChange: true,
    check: {
      command: "note.verify",
      daysAgo: 15,
      evidence:
        "The monthly value dataset groups retained revenue and cash refunded by the return creation date.",
    },
  },
  {
    home: "dataset:storefront-funnel:top_pages",
    type: "Instruction",
    title: "Find pages worth a conversion test",
    body: "Start with a high-traffic page that gets plenty of cart additions but few completed checkouts. Compare it with the same kind of page. This list ranks twelve pages by sessions, not by conversion rate.",
    inclusion: "Reference",
    days: 30,
    onChange: true,
    check: {
      command: "note.verify",
      daysAgo: 9,
      evidence:
        "Confirmed the page type, cart and conversion measures, and descending session order.",
    },
  },
  {
    home: "dataset:weekly-sales:orders_daily",
    type: "Observation",
    title: "Do busier days bring larger baskets?",
    body: "The team suspects large gift orders explain the busiest days. In Order size on busier days, compare days with similar order counts and check the event calendar for promotions. Separate web and POS before drawing a conclusion.",
    inclusion: "Reference",
    days: 30,
    onChange: true,
  },
  {
    home: "skill:weekly-review",
    type: "Instruction",
    title: "Explain a swing without guessing at the cause",
    body: "When a promotion overlaps a large weekly change, give its dates and the channels that moved. Say what else we would need to check before treating the promotion as the cause.",
    inclusion: "Always include",
    days: 90,
    onChange: true,
    check: {
      command: "note.verify",
      daysAgo: 10,
      evidence:
        "Maya reviewed the weekly brief and confirmed the distinction between timing and cause.",
    },
  },
  {
    home: "skill:returns-check",
    type: "Checklist",
    title: "Before sending a product issue to Buying",
    body: "1. Confirm the return reason and affected product.\n2. Compare with the preceding 90 days.\n3. Flag recent orders that still have time to come back.\n4. Include the number of orders behind the rate.",
    inclusion: "Reference",
    days: 30,
    onChange: true,
    check: {
      command: "note.verify",
      daysAgo: 6,
      evidence:
        "Buying reviewed the handoff against the Returns check comparison window and reporting delay.",
    },
  },
  {
    home: "personal",
    type: "Preference",
    title: "How I like to compare stores",
    body: "Put Brooklyn and SoHo side by side. If the pop-up traded fewer days, show the opening dates before comparing weekly totals.",
    inclusion: "Reference",
    days: 90,
    onChange: false,
    check: {
      command: "note.verify",
      daysAgo: 5,
      evidence: "Maya chose the side-by-side view for store reviews.",
    },
  },
  {
    home: "personal",
    type: "Preference",
    title: "My shorthand for a budget decision",
    body: "When I ask whether to increase spend, give me the strongest reason to hold it flat as well. Show the change in dollars, not just the percentage.",
    inclusion: "Reference",
    days: 90,
    onChange: false,
  },
  {
    home: "standalone",
    type: "Note",
    title: "Where to send press samples",
    body: "During the spring preview, the showroom signed for sample deliveries on Tuesdays. Check the current receiving schedule with the events team before promising a courier slot.",
    inclusion: "Reference",
    days: 14,
    onChange: false,
    check: {
      command: "note.verify",
      daysAgo: 23,
      evidence:
        "The preview schedule listed Tuesday receiving hours for the two weeks of the showroom booking.",
    },
  },
];
