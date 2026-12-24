import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { DEFAULT_PLAN_CONFIG } from "../src/lib/plan-config";
import { faqCopy, interviewCopy, landingCopy, termsCopy } from "../src/lib/page-copy";

const arabic = /[\u0600-\u06FF]/;

function read(path: string) {
  return readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
}

describe("Arabic page copy", () => {
  it("wires Landing, FAQ, Terms, and Mock Interview to the language context", () => {
    for (const path of [
      "src/components/Landing.tsx",
      "src/components/Faq.tsx",
      "src/components/Terms.tsx",
      "src/components/MockInterview.tsx",
    ]) {
      const source = read(path);
      expect(source).toContain("useLocale");
      expect(source).toContain("page-copy");
    }
  });

  it("renders Arabic copy that matches plan-config limits and launch truths", () => {
    const landing = landingCopy("ar");
    const faq = faqCopy("ar");
    const terms = termsCopy("ar", DEFAULT_PLAN_CONFIG);
    const interview = interviewCopy("ar");
    const blob = JSON.stringify({ landing, faq, terms, interview });

    expect(arabic.test(landing.title + landing.pricingTitle)).toBe(true);
    expect(arabic.test(faq.title)).toBe(true);
    expect(arabic.test(terms.title + terms.s5Body)).toBe(true);
    expect(arabic.test(interview.lockedTitle + interview.studioBody)).toBe(true);

    expect(landing.priceCharge).toContain(DEFAULT_PLAN_CONFIG.memberPriceUsd.toFixed(2));
    expect(landing.pricingItems.join(" ")).toContain(String(DEFAULT_PLAN_CONFIG.cvLifetimeCap));
    expect(faq.items.some((item) => item.a.includes(String(DEFAULT_PLAN_CONFIG.cvLifetimeCap)))).toBe(true);
    expect(terms.memberBody).toContain(String(DEFAULT_PLAN_CONFIG.cvLifetimeCap));
    expect(terms.s1Body).toContain(String(DEFAULT_PLAN_CONFIG.includedMockInterviews));
    expect(interview.unlockBody).toContain(String(DEFAULT_PLAN_CONFIG.cvLifetimeCap));

    expect(blob).toContain("استخدام عادل");
    expect(blob).toContain("مقابلة تجريبية واحدة");
    expect(interview.lockedBody).toContain("الذكاء الاصطناعي");
    expect(interview.studioBody).toContain("الذكاء الاصطناعي");
    expect(terms.s5Body).toContain("لا تُسجَّل");
    expect(blob.toLowerCase()).not.toContain("unlimited");
    expect(blob).not.toContain("Firecrawl");
    expect(blob).not.toContain("xAI");
    expect(blob).not.toContain("Grok");
    expect(blob).not.toContain("Upstash");
    expect(blob).not.toContain("Hessa");
  });
});
