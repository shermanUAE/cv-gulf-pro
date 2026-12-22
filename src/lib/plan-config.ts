export const TERMS_VERSION = "2026-12-23.v1";

export interface PlanConfig {
  memberPriceAed: number;
  extraMockInterviewAed: number;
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
  creditPack25Credits: number;
  aiReservePct: number;
  avgAiCostAlertAed: number;
}

export const DEFAULT_PLAN_CONFIG: Readonly<PlanConfig> = {
  memberPriceAed: 49,
  extraMockInterviewAed: 9,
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
