/**
 * Pure helpers for invoice follow-up: payment reminders and public share
 * links. Everything here formats server facts; nothing infers a delivery or
 * link state the server did not report.
 */
import type { InvoiceShareLink } from "@/lib/types"

const DELIVERY_STATUS_TEXT: Record<string, string> = {
  queued: "Waiting to send",
  rendering: "Preparing PDF",
  ready: "PDF ready",
  dispatching: "Sending",
  provider_accepted: "Handed to the email service",
  delivered_confirmed: "Delivered",
  bounced: "Could not be delivered",
  retry: "Will try again",
  failed: "Failed",
  uncertain: "Not confirmed",
  suppressed: "Not sent (paid or the balance changed)",
}

/** Reminder delivery state as short text; an unknown state is never shown raw. */
export function deliveryStatusText(status: string): string {
  return DELIVERY_STATUS_TEXT[status] ?? "Not confirmed"
}

/** Expiry choices offered when creating a link (server allows 1–90 days). */
export const SHARE_LINK_EXPIRY_DAYS = [7, 14, 30, 60, 90] as const
export const DEFAULT_SHARE_LINK_EXPIRY_DAYS = 30

export const SHARE_LINK_STATE_LABELS: Record<
  InvoiceShareLink["state"],
  string
> = {
  active: "Active",
  expired: "Expired",
  revoked: "Revoked",
}

/** Customer-facing message shared together with the link. */
export function shareLinkMessage({
  noun = "Invoice",
  documentNumber,
  businessName,
  url,
}: {
  /** "Invoice" (default) or "Quote". */
  noun?: "Invoice" | "Quote"
  documentNumber: string
  businessName: string | null | undefined
  url: string
}): string {
  const from = businessName?.trim() ? ` from ${businessName.trim()}` : ""
  return `${noun} ${documentNumber}${from}: ${url}`
}

/**
 * `https://wa.me/?text=…` share address. Given a saved number's chat link
 * (`https://wa.me/974…`), the message opens in that chat; without one,
 * WhatsApp lets the sender pick the chat.
 */
export function whatsAppShareUrl(message: string, chat?: string): string {
  return `${chat ?? "https://wa.me/"}?text=${encodeURIComponent(message)}`
}

function plural(count: number, noun: string) {
  return `${count} ${count === 1 ? noun : `${noun}s`}`
}

/** "3 views · 1 PDF download" from the link counters. */
export function shareLinkUsage(
  link: Pick<InvoiceShareLink, "view_count" | "download_count">
): string {
  return `${plural(link.view_count, "view")} · ${plural(link.download_count, "PDF download")}`
}
