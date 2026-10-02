import { createHash, webcrypto } from "node:crypto"
import { afterEach, describe, expect, it, vi } from "vite-plus/test"
import {
  deliveryCanRetry,
  deliveryStatusLabel,
  verifyArtifactBlob,
  type DocumentArtifact,
  type DocumentDelivery,
} from "./document-delivery"
const record: DocumentDelivery = {
  id: "delivery",
  document_id: "sale",
  snapshot_version: 1,
  snapshot_checksum: "a".repeat(64),
  artifact_id: null,
  recipient: { email: "recipient@example.test", display_name: null },
  version: 2,
  status: "failed",
  attempts: 1,
  max_attempts: 3,
  retry_at: null,
  provider_message_id: null,
  provider_accepted_at: null,
  delivered_confirmed_at: null,
  local_captured_at: null,
  last_error_code: null,
  created_at: "2026-10-02T10:00:00Z",
  updated_at: "2026-10-02T10:00:00Z",
}
afterEach(() => vi.unstubAllGlobals())
describe("artifact integrity and delivery consequences", () => {
  it("checks exact binary length and SHA256 before exposing download bytes", async () => {
    vi.stubGlobal("crypto", webcrypto)
    const bytes = new TextEncoder().encode("%PDF-1.4\nfixture\n%%EOF")
    const artifact: DocumentArtifact = {
      id: "artifact",
      document_id: "sale",
      snapshot_version: 1,
      snapshot_checksum: "a".repeat(64),
      selection: { template: "simple", template_version: 1, paper: "a4" },
      byte_length: bytes.length,
      pdf_checksum: createHash("sha256").update(bytes).digest("hex"),
      created_at: "2026-10-02T10:00:00Z",
    }
    const blob = new Response(bytes).blob()
    await expect(
      verifyArtifactBlob(await blob, artifact)
    ).resolves.toBeUndefined()
    await expect(
      verifyArtifactBlob(await blob, {
        ...artifact,
        byte_length: bytes.length + 1,
      })
    ).rejects.toThrow("size or checksum")
    await expect(
      verifyArtifactBlob(await blob, {
        ...artifact,
        pdf_checksum: "0".repeat(64),
      })
    ).rejects.toThrow("integrity")
  })
  it("permits bounded failed/retry commands and blocks uncertain, accepted, bounced, captured and exhausted outcomes", () => {
    expect(deliveryCanRetry(record)).toBe(true)
    expect(deliveryCanRetry({ ...record, status: "retry" })).toBe(true)
    for (const status of [
      "uncertain",
      "provider_accepted",
      "delivered_confirmed",
      "bounced",
      "suppressed",
      "dispatching",
    ] as const)
      expect(deliveryCanRetry({ ...record, status })).toBe(false)
    for (const evidence of [
      { provider_message_id: "provider-id" },
      { provider_accepted_at: record.updated_at },
      { delivered_confirmed_at: record.updated_at },
      { local_captured_at: record.updated_at },
      { attempts: 3 },
    ])
      expect(deliveryCanRetry({ ...record, ...evidence })).toBe(false)
  })
  it("distinguishes local capture, provider acceptance and confirmed receipt in visible text", () => {
    expect(
      deliveryStatusLabel({
        ...record,
        status: "ready",
        local_captured_at: record.updated_at,
      })
    ).toContain("not sent")
    expect(
      deliveryStatusLabel({ ...record, status: "provider_accepted" })
    ).toContain("receipt unconfirmed")
    expect(
      deliveryStatusLabel({ ...record, status: "delivered_confirmed" })
    ).toBe("Delivery confirmed")
    expect(deliveryStatusLabel({ ...record, status: "uncertain" })).toContain(
      "reconciliation"
    )
  })
})
