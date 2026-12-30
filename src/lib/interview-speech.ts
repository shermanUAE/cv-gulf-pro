export type RecResult = { isFinal: boolean; 0: { transcript: string } };
export type RecEvent = { resultIndex: number; results: ArrayLike<RecResult> };
export type Recognition = {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  start(): void;
  stop(): void;
  abort(): void;
  onresult: ((event: RecEvent) => void) | null;
  onend: (() => void) | null;
  onerror: ((event: { error: string }) => void) | null;
};

export function recognitionCtor(): (new () => Recognition) | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as { SpeechRecognition?: new () => Recognition; webkitSpeechRecognition?: new () => Recognition };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

export function speechSynthesisAvailable(): boolean {
  return typeof window !== "undefined" && "speechSynthesis" in window;
}

export function recognitionLang(locale: "en" | "ar", navigatorLanguage = ""): string {
  if (locale === "ar") return "ar-AE";
  return /^en-GB\b/i.test(navigatorLanguage) ? "en-GB" : "en-US";
}

export function mergeTranscript(committed: string, finalChunk: string, interimChunk: string): string {
  return [committed, finalChunk, interimChunk].map((part) => part.trim()).filter(Boolean).join(" ").replace(/\s+/g, " ").trim();
}

const malePatterns = [
  /Microsoft (Guy|Andrew|Christopher|Eric|Brian|Davis|Roger|Steffan|Jason|Tony).*Online/i,
  /Google UK English Male/i,
  /Microsoft (David|Mark|George|Ryan)/i,
  /^(Daniel|Alex|Aaron|Arthur|Fred|Tom|Evan|Reed|Rishi|Oliver|Gordon|Lee|Nathan|Maged|Tarik)\b/i,
  /\bmale\b/i,
];

export function pickVoice(locale: "en" | "ar"): SpeechSynthesisVoice | null {
  if (!speechSynthesisAvailable()) return null;
  const voices = window.speechSynthesis.getVoices();
  const langPrefix = locale === "ar" ? /^ar(-|_|$)/i : /^en(-|_|$)/i;
  const pool = voices.filter((voice) => langPrefix.test(voice.lang));
  for (const pattern of malePatterns) {
    const match = pool.find((voice) => pattern.test(voice.name) && !/female/i.test(voice.name));
    if (match) return match;
  }
  if (locale === "ar") return pool[0] ?? null;
  return pool.find((voice) => /en-GB/i.test(voice.lang)) ?? pool.find((voice) => /en-US/i.test(voice.lang)) ?? pool[0] ?? null;
}
