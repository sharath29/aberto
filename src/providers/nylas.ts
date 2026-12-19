import { env } from "@/lib/env";
import { ProviderError } from "./crustdata";

const toHtml = (text: string) =>
  text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/\r?\n/g, "<br>");

export const emailTransportReady = () => !!(process.env.NYLAS_API_KEY && env.nylasGrant && env.testInbox);

export async function sendTestEmail(i: { subject: string; body: string; recipientName: string; intendedEmail?: string }, fetchImpl: typeof fetch = fetch): Promise<{ provider_id: string; sent_to: string }> {
  if (!emailTransportReady()) throw new ProviderError("nylas", "email transport is not configured");
  const to = env.testInbox;
  const res = await fetchImpl(`${env.nylasUri}/v3/grants/${env.nylasGrant}/messages/send`, {
    method: "POST",
    headers: { Authorization: `Bearer ${process.env.NYLAS_API_KEY}`, "content-type": "application/json" },
    body: JSON.stringify({ to: [{ email: to }], subject: `[Aberto test → ${i.recipientName}] ${i.subject}`, body: toHtml(i.intendedEmail ? `[Aberto test] Intended recipient: ${i.recipientName} <${i.intendedEmail}>\n\n${i.body}` : i.body) }),
    signal: AbortSignal.timeout(30000),
  });
  if (!res.ok) throw new ProviderError("nylas", `HTTP ${res.status}`, res.status);
  const json = await res.json();
  return { provider_id: json?.data?.id ?? "unknown", sent_to: to };
}
