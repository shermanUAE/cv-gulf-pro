import { describe, expect, it } from "vitest";
import { route } from "../server/router.js";

describe("PayNow status rewrite", () => {
  it("serves membership payment status through the rewritten paynow router path", async () => {
    const response = await route(
      new Request("https://www.cvgulfpro.com/api/payments/paynow/initiate?__cvgp_path=status&reference=missing"),
    );
    expect(response.status).toBe(401);
    const body = (await response.json()) as { code?: string };
    expect(body.code).toBe("unauthorized");
  });
});
