import { createHash, timingSafeEqual } from "node:crypto";

export function computePaynowHash(fields: Record<string, string>, integrationKey: string): string {
  let concat = "";
  for (const [k, v] of Object.entries(fields)) {
    if (k.toLowerCase() === "hash") continue;
    concat += v;
  }
  concat += integrationKey;
  return createHash("sha512").update(concat, "utf8").digest("hex").toUpperCase();
}

export function safeEqualHash(a: string, b: string): boolean {
  const left = Buffer.from(a.trim().toUpperCase());
  const right = Buffer.from(b.trim().toUpperCase());
  return left.length === right.length && timingSafeEqual(left, right);
}

export function normalizeAmount(value: string | number | undefined): string {
  const amount = Number(value);
  if (!Number.isFinite(amount)) return "";
  return amount.toFixed(2);
}

export function verifyPaynowFieldsHash(fields: Record<string, string>, integrationKey: string): boolean {
  if (!fields.hash) return false;
  return safeEqualHash(fields.hash, computePaynowHash(fields, integrationKey));
}

export async function pollPaynowStatus(pollUrl: string, integrationKey: string): Promise<Record<string, string> | null> {
  try {
    const response = await fetch(pollUrl, { method: "POST", signal: AbortSignal.timeout(10_000) });
    const text = await response.text();
    const fields = Object.fromEntries(new URLSearchParams(text).entries());
    if (!verifyPaynowFieldsHash(fields, integrationKey)) return null;
    return fields;
  } catch {
    return null;
  }
}

export function isPaidStatus(status: string | undefined): boolean {
  const normalized = (status ?? "").trim().toLowerCase();
  return normalized === "paid" || normalized === "awaiting delivery" || normalized === "delivered";
}
