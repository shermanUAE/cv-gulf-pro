import { AiError } from "../src/lib/ai-schemas.js";

export function premiumInterviewVoiceEnabled(): boolean {
  const raw = process.env.FF_PREMIUM_INTERVIEW_VOICE?.trim().toLowerCase();
  return raw === "true" || raw === "1" || raw === "on";
}

export async function synthesizePremiumInterviewVoice(text: string, language: "en" | "ar"): Promise<{ bytes: Uint8Array; contentType: string }> {
  if (!premiumInterviewVoiceEnabled()) {
    throw new AiError(404, "premium_voice_disabled", "Premium interview voice is not enabled.");
  }
  const key = process.env.XAI_API_KEY?.trim();
  if (!key) throw new AiError(503, "missing_key", "The interviewer voice is not available right now.");
  const spoken = text.trim().slice(0, 600);
  if (!spoken) throw new AiError(400, "invalid", "Nothing to speak.");
  let response: Response;
  try {
    response = await fetch("https://api.x.ai/v1/tts", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${key}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        text: spoken,
        language: language === "ar" ? "ar-AE" : "en",
        voice_id: "rex",
      }),
      signal: AbortSignal.timeout(20_000),
    });
  } catch {
    throw new AiError(502, "upstream", "The interviewer voice could not be reached.");
  }
  if (!response.ok) throw new AiError(502, "upstream", "The interviewer voice could not be generated.");
  const contentType = response.headers.get("content-type") || "audio/mpeg";
  if (contentType.includes("application/json")) {
    const payload = (await response.json()) as { audio?: string; content_type?: string };
    if (!payload.audio) throw new AiError(502, "empty", "The interviewer voice returned no audio.");
    const binary = Uint8Array.from(Buffer.from(payload.audio, "base64"));
    return { bytes: binary, contentType: payload.content_type || "audio/mpeg" };
  }
  return { bytes: new Uint8Array(await response.arrayBuffer()), contentType };
}
