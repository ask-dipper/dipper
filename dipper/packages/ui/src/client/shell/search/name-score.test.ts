// Core's scorer ranks as cmdk's does, which the search box used before commands ranked by it too.
import { nameScore } from "@dipper/core/browser";
import { expect, it } from "bun:test";
import { defaultFilter } from "cmdk";

const NAMES = [
  "Net revenue",
  "Contribution margin",
  "Orders by sales-channel",
  "AOV (first order)",
  "sales.net_revenue",
  "Weekly   sales / review",
  "Repeat rate",
  "ROAS",
  "",
];
const TYPED =
  "net rvenue,Revneue,contributon margin,retun,orders,oders,sales chanel,aov,FIRST,sr,s r,weekly review,eekly,rraoss,(first,net_rev,a,order order,reppeat,margin co,-, ".split(
    ",",
  );

it("scores every name as cmdk scores it", () => {
  for (const name of NAMES) {
    for (const typed of TYPED) {
      for (const keywords of [[], ["turnover", "Top-line sales"]]) {
        const gap = nameScore(name, typed, keywords) - defaultFilter(name, typed, keywords);
        expect({ name, typed, same: Math.abs(gap) < 1e-10 }).toEqual({ name, typed, same: true });
      }
    }
  }
});
