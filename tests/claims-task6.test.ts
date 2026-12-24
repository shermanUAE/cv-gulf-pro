import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { DEFAULT_PLAN_CONFIG } from "../src/lib/plan-config";

function read(path: string) {
  return readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
}

describe("Task 6 — product claims match plan config", () => {
  const landing = read("src/components/Landing.tsx");
  const faq = read("src/components/Faq.tsx");
  const membership = read("src/components/MembershipModal.tsx");
  const terms = read("src/components/Terms.tsx");
  const i18n = read("src/lib/i18n.tsx");
  const interviewUi = read("src/components/MockInterview.tsx");
  const interviewServer = read("server/mock-interview.ts");
  const toolkit = read("src/components/Toolkit.tsx");
  const surfaces = [landing, faq, membership, terms, i18n, interviewUi, toolkit].join("\n");

  it("shows the configured CV and interview limits in English and Arabic", () => {
    expect(DEFAULT_PLAN_CONFIG.cvLifetimeCap).toBe(100);
    expect(DEFAULT_PLAN_CONFIG.includedMockInterviews).toBe(1);
    expect(DEFAULT_PLAN_CONFIG.memberPriceAed).toBe(49);
    expect(DEFAULT_PLAN_CONFIG.memberPriceUsd).toBe(13.35);
    expect(surfaces).toContain("up to 100");
    expect(surfaces).toContain("fair use");
    expect(surfaces).toContain("1 included mock interview");
    expect(i18n).toContain("حتى 100 تنزيل للسيرة الذاتية (استخدام عادل)");
    expect(i18n).toContain("مقابلة تجريبية واحدة مشمولة ثم مقابلات إضافية مدفوعة");
    expect(membership).toContain("memberPriceUsd.toFixed(2)");
    expect(landing).toContain("AED 49 (charged as USD 13.35)");
  });

  it("removes unlimited claims, recording promises, testimonials, and persona concealment", () => {
    expect(surfaces.toLowerCase()).not.toContain("unlimited");
    expect(surfaces).not.toContain("بلا حد");
    expect(terms).not.toContain("stored recording");
    expect(terms).not.toContain("Mock Interview Recordings");
    expect(landing).not.toContain("Members, in their own words");
    expect(landing).not.toContain("Hessa");
    expect(interviewUi).toContain("AI interviewer");
    expect(toolkit).toContain("AI interviewer");
    expect(interviewServer).toContain("AI interviewer");
    expect(interviewServer).not.toContain("white British-American");
    expect(interviewServer).not.toContain("Never mention being an AI");
  });
});
