export const TERMS_VERSION = "2026-12-23.v1";

export interface PlanConfig {
  memberPriceAed: number;
  memberPriceUsd: number;
  memberChargeCurrency: "USD";
  extraMockInterviewAed: number;
  extraMockInterviewUsd: number;
  platinumPriceAed: number;
  cvLifetimeCap: number;
  coverLetterLifetimeCap: number;
  dailyAiCvCoverLimit: number;
  dailyAiInsightsLimit: number;
  includedMockInterviews: number;
  visitorFreeCoverLetters: number;
  visitorFreeGuideDownloads: number;
  paidGuideDownloads: number;
  creditPack25PriceAed: number;
  creditPack25PriceUsd: number;
  aedPerUsd: number;
  creditPack25Credits: number;
  aiReservePct: number;
  avgAiCostAlertAed: number;
}

export const DEFAULT_PLAN_CONFIG: Readonly<PlanConfig> = {
  memberPriceAed: 49,
  memberPriceUsd: 13.35,
  memberChargeCurrency: "USD",
  extraMockInterviewAed: 9,
  extraMockInterviewUsd: 2.45,
  platinumPriceAed: 790,
  cvLifetimeCap: 100,
  coverLetterLifetimeCap: 100,
  dailyAiCvCoverLimit: 10,
  dailyAiInsightsLimit: 20,
  includedMockInterviews: 1,
  visitorFreeCoverLetters: 1,
  visitorFreeGuideDownloads: 1,
  paidGuideDownloads: 10,
  creditPack25PriceAed: 29,
  creditPack25PriceUsd: 7.9,
  aedPerUsd: 3.6725,
  creditPack25Credits: 25,
  aiReservePct: 30,
  avgAiCostAlertAed: 15,
};

export type FeatureFlags = {
  overstayGuide: boolean;
  platinumWaitlist: boolean;
  usageLimits: boolean;
  botProtection: boolean;
};

export const DEFAULT_FEATURE_FLAGS: Readonly<FeatureFlags> = {
  overstayGuide: false,
  platinumWaitlist: false,
  usageLimits: false,
  botProtection: false,
};

export const SUPPORT_EMAIL = "support@cvgulfpro.com";
