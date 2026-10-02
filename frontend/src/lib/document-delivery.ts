import { apiBlob, apiRequest } from "./http"
import type { RequestOptions } from "./http"
export type ArtifactSelection = {
  template: "simple" | "detailed"
  template_version: 1
  paper: "a4" | "a5" | "thermal"
}
export type DocumentArtifact = {
  id: string
  document_id: string
  snapshot_version: number
  snapshot_checksum: string
  selection: ArtifactSelection
  pdf_checksum: string
  byte_length: number
  created_at: string
}
export type DeliveryStatus =
  | "queued"
  | "rendering"
  | "ready"
  | "dispatching"
  | "provider_accepted"
  | "delivered_confirmed"
  | "bounced"
  | "retry"
  | "failed"
  | "uncertain"
  | "suppressed"
export type DocumentDelivery = {
  id: string
  document_id: string
  snapshot_version: number
  snapshot_checksum: string
  artifact_id: string | null
  recipient: { email: string; display_name: string | null }
  version: number
  status: DeliveryStatus
  attempts: number
  max_attempts: number
  retry_at: string | null
  provider_message_id: string | null
  provider_accepted_at: string | null
  delivered_confirmed_at: string | null
  local_captured_at: string | null
  last_error_code: string | null
  created_at: string
  updated_at: string
}
export type ArtifactCommand = {
  expected_snapshot_version: number
  selection: ArtifactSelection
  idempotency_key: string
}
export type DeliveryCommand = ArtifactCommand & {
  recipient: DocumentDelivery["recipient"]
}
export type DeliveryRetry = {
  expected_delivery_version: number
  idempotency_key: string
  reason: string
}
const path = (document: string) =>
  `/api/documents/${encodeURIComponent(document)}`
export const createDocumentArtifact = (
  document: string,
  body: ArtifactCommand
) =>
  apiRequest<DocumentArtifact>("POST", `${path(document)}/artifacts`, { body })
export const listDocumentDeliveries = (
  document: string,
  signal?: AbortSignal
) =>
  apiRequest<DocumentDelivery[]>("GET", `${path(document)}/deliveries`, {
    signal,
  })
export const requestDocumentDelivery = (
  document: string,
  body: DeliveryCommand
) =>
  apiRequest<DocumentDelivery>("POST", `${path(document)}/deliveries`, { body })
export const retryDocumentDelivery = (
  document: string,
  delivery: string,
  body: DeliveryRetry
) =>
  apiRequest<DocumentDelivery>(
    "POST",
    `${path(document)}/deliveries/${encodeURIComponent(delivery)}/retry`,
    { body }
  )
export const downloadDocumentArtifact = (
  document: string,
  artifact: string,
  options?: RequestOptions
) =>
  apiBlob(
    `${path(document)}/artifacts/${encodeURIComponent(artifact)}/download`,
    options
  )
export async function verifyArtifactBlob(
  blob: Blob,
  artifact: DocumentArtifact
) {
  if (
    blob.size !== artifact.byte_length ||
    !Number.isSafeInteger(artifact.byte_length) ||
    !/^[a-f0-9]{64}$/.test(artifact.pdf_checksum)
  )
    throw new Error(
      "The PDF does not match its recorded artifact size or checksum."
    )
  const digest = await crypto.subtle.digest("SHA-256", await blob.arrayBuffer())
  const checksum = Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, "0")
  ).join("")
  if (checksum !== artifact.pdf_checksum)
    throw new Error(
      "The PDF failed artifact integrity verification. Reload and retry."
    )
}
export function deliveryCanRetry(delivery: DocumentDelivery) {
  return (
    ["retry", "failed"].includes(delivery.status) &&
    delivery.attempts < delivery.max_attempts &&
    !delivery.provider_message_id &&
    !delivery.provider_accepted_at &&
    !delivery.delivered_confirmed_at &&
    !delivery.local_captured_at
  )
}
export function deliveryStatusLabel(delivery: DocumentDelivery) {
  const labels: Record<DeliveryStatus, string> = {
    queued: "Queued",
    rendering: "Rendering PDF",
    ready: delivery.local_captured_at
      ? "Captured locally · not sent"
      : "PDF ready",
    dispatching: "Dispatch in progress",
    provider_accepted: "Accepted by email provider · receipt unconfirmed",
    delivered_confirmed: "Delivery confirmed",
    bounced: "Bounced",
    retry: "Retry scheduled",
    failed: "Failed",
    uncertain: "Outcome uncertain · reconciliation required",
    suppressed: "Suppressed",
  }
  return labels[delivery.status] ?? delivery.status
}

export type ArtifactIdentity = {
  documentId: string
  revision: number
  checksum: string
  selection: ArtifactSelection
}
export function assertArtifactIdentity(
  artifact: DocumentArtifact,
  expected: ArtifactIdentity
) {
  if (
    artifact.document_id !== expected.documentId ||
    artifact.snapshot_version !== expected.revision ||
    artifact.snapshot_checksum !== expected.checksum ||
    artifact.selection.template !== expected.selection.template ||
    artifact.selection.template_version !==
      expected.selection.template_version ||
    artifact.selection.paper !== expected.selection.paper
  )
    throw new Error(
      "The artifact does not match the reviewed document, revision and output selection. Reload before downloading."
    )
}
/** Requests a browser download only after caller verifies the private artifact bytes. */
export function requestPdfDownload(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob)
  const link = window.document.createElement("a")
  link.href = url
  link.download = `${filename.replace(/[^A-Za-z0-9_-]/g, "_")}.pdf`
  link.click()
  window.setTimeout(() => URL.revokeObjectURL(url), 30_000)
}
