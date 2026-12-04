import { describe, expect, it, vi } from "vitest";
import { avreaCredit, pickRunner } from "./runner.ts";

const BLACKSMITH = "blacksmith-4vcpu-ubuntu-2404-arm";
const AVREA = "avrea-ubuntu-latest-4-vcpu-8gb";
const GITHUB = "ubuntu-24.04";

const avrea = (cents: number | undefined) =>
  vi.fn<() => Promise<number | undefined>>().mockResolvedValue(cents);
type Request = Parameters<typeof avreaCredit>[3];

describe("CI runner selection", () => {
  it("prefers Blacksmith with verified headroom and avoids querying Avrea", async () => {
    const balance = avrea(100);
    expect(await pickRunner("auto", "2899.5", balance)).toMatchObject({ runner: BLACKSMITH });
    expect(balance).not.toHaveBeenCalled();
  });

  it.each(["2900", "", "-1", "Infinity", "bad"])(
    "uses Avrea with headroom when Blacksmith usage is %j",
    async (usage) => {
      expect(await pickRunner("auto", usage, avrea(51))).toMatchObject({ runner: AVREA });
    },
  );

  it.each([0, 50, undefined])("falls back to GitHub when Avrea credit is %j", async (credit) => {
    expect(await pickRunner("auto", "3000", avrea(credit))).toMatchObject({ runner: GITHUB });
  });

  it.each([
    ["blacksmith", BLACKSMITH],
    ["avrea", AVREA],
    ["github-hosted", GITHUB],
  ])("honors a manual choice of %s without checking balances", async (choice, runner) => {
    const balance = avrea(100);
    expect(await pickRunner(choice, "", balance)).toMatchObject({ runner });
    expect(balance).not.toHaveBeenCalled();
  });
});

describe("Avrea credit lookup", () => {
  function reply(data: unknown): Response {
    return Response.json({ data });
  }

  it("discovers the GitHub organization's Avrea ID and reads its current credit", async () => {
    const fetcher = vi
      .fn<Request>()
      .mockResolvedValueOnce(
        reply([
          { slug: "other", organization_id: "org-other" },
          { slug: "ask-dipper", organization_id: "org-dipper" },
        ]),
      )
      .mockResolvedValueOnce(reply({ free_tier_cents_remaining: 200 }));
    expect(await avreaCredit("fake-token", "", "ask-dipper", fetcher)).toBe(200);
    expect(fetcher).toHaveBeenNthCalledWith(
      2,
      "https://api.avrea.com/orgs/org-dipper/billing/current-usage",
      expect.objectContaining({ redirect: "error" }),
    );
  });

  it("uses an explicit Avrea ID and treats an invalid or rejected balance as unknown", async () => {
    const fetcher = vi
      .fn<Request>()
      .mockResolvedValueOnce(reply({ free_tier_cents_remaining: "200" }))
      .mockResolvedValueOnce(new Response(null, { status: 403 }));
    expect(await avreaCredit("fake-token", "org-dipper", "ask-dipper", fetcher)).toBeUndefined();
    expect(await avreaCredit("fake-token", "org-dipper", "ask-dipper", fetcher)).toBeUndefined();
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it("does not query Avrea with an unset placeholder", async () => {
    const fetcher = vi.fn<Request>();
    expect(await avreaCredit("UNCONFIGURED", "org-dipper", "ask-dipper", fetcher)).toBeUndefined();
    expect(fetcher).not.toHaveBeenCalled();
  });
});
