import { apiBlob, apiRequest, type RequestOptions } from "./http"
import type {
  ArtifactCommand,
  DocumentArtifact,
  DocumentDelivery,
} from "./document-delivery"
import type { RenderDocument } from "./render-document"
import type { ShopLocation } from "./shop-location"
import type { DocumentAppearanceWire, RenderIssuerPresentation } from "./types"
export type QuoteParty = {
  contact_name?: string | null
  display_name: string
  legal_name: string | null
  address: string | null
  phone: string | null
  email: string | null
}
export type QuoteSnapshot = {
  party_id?: string | null
  business: QuoteParty
  customer: QuoteParty | null
  quote_number: string
  currency: string
  tax_label: string
  terms: string | null
  payment_terms_days: number | null
  customer_reference: string | null
  lines: {
    line_no: number
    description: string
    sku: string | null
    quantity: string
    unit_symbol: string | null
    unit_price: string
    gross: string
    discount: string
    net: string
  }[]
  gross: string
  discount: string
  net: string
  /** Payment details, footer, return policy and logo frozen with this revision (0079). */
  issuer_presentation?: RenderIssuerPresentation | null
}
export type QuoteRevision = {
  render_document: RenderDocument
  render_document_sha256: string
  quote_id: string
  revision_id: string
  revision_number: number
  version: number
  snapshot_hash: string
  expires_at: string
  issued_at: string
  state: "pending" | "accepted" | "superseded" | "cancelled" | "declined"
  snapshot: QuoteSnapshot
  non_reserving: boolean
  /** Staff-only customer decline facts, present for a declined revision. */
  decline?: QuoteDecline | null
  /** Look frozen with this version (0136); absent → the original paper. */
  appearance?: DocumentAppearanceWire | null
  /** The quote's title frozen with this version (0136). */
  title?: string | null
  /** Who signs for the shop on this version, when the server says. */
  signer_name?: string | null
}
/** A customer's recorded decline of a revision (staff view only). */
export type QuoteDecline = {
  declined_at: string
  /** Optional customer reason; never echoed on the public page. */
  reason: string | null
  recipient_email: string
}
export type CustomerQuote = Omit<QuoteRevision, "issued_at" | "decline"> & {
  /** Null for a view link shared on WhatsApp or copied. */
  recipient_email: string | null
  /** True only for an emailed link, which can accept or decline. */
  can_respond: boolean
  consent_version: string
  consent_text: string
  /** The shop's location; the page shows amounts and dates in it. */
  location: ShopLocation
  /** Present only for a declined revision; the reason is never returned. */
  declined_at?: string
}
/** Customer decline of the bound pending revision (anonymous, idempotent). */
export type CustomerQuoteDecline = {
  idempotency_key: string
  expected_version: number
  revision_id: string
  snapshot_hash: string
  recipient_email: string
  /** Optional, at most 1000 characters; blank means none. */
  reason?: string | null
}
export type QuoteDeclineReceipt = {
  decline_id: string
  business_id: string
  quote_id: string
  revision_id: string
  snapshot_hash: string
  version: number
  declined_at: string
}
/** Longest decline reason the server accepts. */
export const QUOTE_DECLINE_REASON_LIMIT = 1000
export type QuoteApprovalReceipt = {
  approval_id: string
  business_id: string
  quote_id: string
  revision_id: string
  snapshot_hash: string
  accepted_version: number
  accepted_at: string
  non_reserving: boolean
}
export type QuoteIssue = {
  idempotency_key: string
  expected_version: number
  revalidation_token: string
  price_action: "keep" | "refresh"
  expires_at: string
  terms?: string | null
  customer_reference?: string | null
}
export type QuoteRevisionCommand = {
  idempotency_key: string
  expected_version: number
  revision_id: string
  snapshot_hash: string
  reason: string
}
export type QuoteSend = {
  idempotency_key: string
  expected_version: number
  snapshot_hash: string
  recipient_email: string
  recipient_name: string | null
  expires_at: string
  selection: {
    template: "simple" | "detailed"
    template_version: 1
    paper: "a4" | "a5" | "thermal"
  }
}
export type QuoteSendResult = {
  quote_id: string
  revision_id: string
  grant_id: string
  delivery_id: string
  delivery_status: string
  version: number
}
export type CustomerQuoteCommand = {
  idempotency_key: string
  expected_version: number
  revision_id: string
  snapshot_hash: string
  recipient_email: string
  signer_name: string
  consent: true
  consent_version: string
}
const quotePath = (id: string) => `/api/sales-work/${encodeURIComponent(id)}`
export const fetchQuoteRevision = (id: string, signal?: AbortSignal) =>
  apiRequest<QuoteRevision>("GET", `${quotePath(id)}/quote-revision`, {
    signal,
  })
export const issueQuoteRevision = (id: string, body: QuoteIssue) =>
  apiRequest<QuoteRevision>("POST", `${quotePath(id)}/quote-revisions`, {
    body,
  })
export const approveStaffQuote = (id: string, body: QuoteRevisionCommand) =>
  apiRequest<QuoteApprovalReceipt>(
    "POST",
    `${quotePath(id)}/quote-revisions/${encodeURIComponent(body.revision_id)}/accept`,
    { body }
  )
export const reviseQuote = (id: string, body: QuoteRevisionCommand) =>
  apiRequest<{
    quote_id: string
    revision_id: string
    version: number
    status: string
  }>(
    "POST",
    `${quotePath(id)}/quote-revisions/${encodeURIComponent(body.revision_id)}/revise`,
    { body }
  )
export const sendQuote = (id: string, revision: string, body: QuoteSend) =>
  apiRequest<QuoteSendResult>(
    "POST",
    `${quotePath(id)}/quote-revisions/${encodeURIComponent(revision)}/send`,
    { body }
  )
/** How a quote link reached the customer. Email links can accept. */
export type QuoteLinkChannel = "email" | "whatsapp" | "link"
export type QuoteShare = {
  idempotency_key: string
  expected_version: number
  snapshot_hash: string
  channel: Exclude<QuoteLinkChannel, "email">
  expires_at: string
}
export type QuoteLink = {
  id: string
  quote_id: string
  revision_id: string
  revision_number: number
  channel: QuoteLinkChannel
  scope: "view" | "approve"
  state: "active" | "expired" | "revoked"
  recipient_email: string | null
  created_at: string
  expires_at: string
  created_by_name: string | null
  revoked_at: string | null
}
/** `url` is present only on the first response; a replay returns null. */
export type QuoteShareResult = QuoteLink & {
  url: string | null
  replayed: boolean
}
export const shareQuote = (id: string, revision: string, body: QuoteShare) =>
  apiRequest<QuoteShareResult>(
    "POST",
    `${quotePath(id)}/quote-revisions/${encodeURIComponent(revision)}/share-links`,
    { body }
  )
export const listQuoteLinks = (id: string, signal?: AbortSignal) =>
  apiRequest<QuoteLink[]>("GET", `${quotePath(id)}/quote-links`, { signal })
export const revokeQuoteLink = (
  id: string,
  grant: string,
  body: QuoteRevisionCommand
) =>
  apiRequest<{
    quote_id: string
    revision_id: string
    version: number
    status: string
  }>(
    "POST",
    `${quotePath(id)}/quote-grants/${encodeURIComponent(grant)}/revoke`,
    { body }
  )
const publicPath = (business: string, id: string) =>
  `/api/public/businesses/${encodeURIComponent(business)}/quotes/${encodeURIComponent(id)}`
export const fetchCustomerQuote = (
  business: string,
  id: string,
  token: string
) =>
  apiRequest<CustomerQuote>("GET", publicPath(business, id), {
    anonymous: true,
    headers: { Authorization: `Bearer ${token}` },
  })
export const approveCustomerQuote = (
  business: string,
  id: string,
  token: string,
  body: CustomerQuoteCommand
) =>
  apiRequest<QuoteApprovalReceipt>(
    "POST",
    `${publicPath(business, id)}/approve`,
    { anonymous: true, headers: { Authorization: `Bearer ${token}` }, body }
  )
export const declineCustomerQuote = (
  business: string,
  id: string,
  token: string,
  body: CustomerQuoteDecline
) =>
  apiRequest<QuoteDeclineReceipt>(
    "POST",
    `${publicPath(business, id)}/decline`,
    { anonymous: true, headers: { Authorization: `Bearer ${token}` }, body }
  )
const tokens = new Map<string, string>()
export function captureQuoteToken() {
  const path = window.location.pathname
  if (window.location.hash) {
    const value = new URLSearchParams(window.location.hash.slice(1)).get(
      "token"
    )
    window.history.replaceState(
      window.history.state,
      "",
      window.location.pathname + window.location.search
    )
    tokens.delete(path)
    if (value && value.length <= 2048 && /^[A-Za-z0-9_.-]+$/.test(value))
      tokens.set(path, value)
  }
  return tokens.get(path) ?? null
}
export function clearQuoteToken() {
  tokens.delete(window.location.pathname)
}

const pendingViews = new Map<string, Promise<CustomerQuote>>()
/** Memory-only in-flight dedupe avoids duplicate StrictMode token requests. */
export function loadCustomerQuoteOnce(
  business: string,
  id: string,
  token: string
) {
  const key = `${business}:${id}:${token}`
  const existing = pendingViews.get(key)
  if (existing) return existing
  const request = fetchCustomerQuote(business, id, token)
  pendingViews.set(key, request)
  void request.finally(() => pendingViews.delete(key)).catch(() => undefined)
  return request
}

const staffRevisionPath = (id: string, revision: string) =>
  `${quotePath(id)}/quote-revisions/${encodeURIComponent(revision)}`
export const listQuoteDeliveries = (
  id: string,
  revision: string,
  signal?: AbortSignal
) =>
  apiRequest<DocumentDelivery[]>(
    "GET",
    `${staffRevisionPath(id, revision)}/deliveries`,
    { signal }
  )
export const createQuoteArtifact = (
  id: string,
  revision: string,
  body: ArtifactCommand
) =>
  apiRequest<DocumentArtifact>(
    "POST",
    `${staffRevisionPath(id, revision)}/artifacts`,
    { body }
  )
export const downloadQuoteArtifact = (
  id: string,
  revision: string,
  artifact: string,
  options?: RequestOptions
) =>
  apiBlob(
    `${staffRevisionPath(id, revision)}/artifacts/${encodeURIComponent(artifact)}/download`,
    options
  )
