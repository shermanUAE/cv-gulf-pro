let lastEmailForTests: { to: string; subject: string; text: string } | null = null;

function emailDebugEnabled() {
  return Boolean(process.env.VITEST) || process.env.NODE_ENV === "test";
}

export function peekLastTransactionalEmailForTests() {
  return emailDebugEnabled() ? lastEmailForTests : null;
}

export function resetLastTransactionalEmailForTests() {
  lastEmailForTests = null;
}

export async function sendTransactionalEmail(input: {
  to: string;
  subject: string;
  text: string;
}): Promise<{ sent: boolean; reason?: string }> {
  if (emailDebugEnabled()) {
    lastEmailForTests = { to: input.to, subject: input.subject, text: input.text };
  }
  const resendKey = process.env.RESEND_API_KEY?.trim();
  const fromEmail = process.env.RESEND_FROM_EMAIL?.trim() || process.env.SUPPORT_FROM_EMAIL?.trim() || "CV Gulf Pro <support@cvgulfpro.com>";
  if (!resendKey) {
    if (process.env.NODE_ENV !== "production" && process.env.VERCEL_ENV !== "production") {
      console.info("[email] Transactional email was not sent because RESEND_API_KEY is unset.");
    } else {
      console.error("[email] Transactional email failed: email provider is not configured.");
    }
    return { sent: false, reason: "email_not_configured" };
  }
  try {
    const response = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${resendKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        from: fromEmail,
        to: [input.to],
        subject: input.subject,
        text: input.text,
      }),
      signal: AbortSignal.timeout(8000),
    });
    return response.ok ? { sent: true } : { sent: false, reason: "email_send_failed" };
  } catch {
    return { sent: false, reason: "email_send_failed" };
  }
}
