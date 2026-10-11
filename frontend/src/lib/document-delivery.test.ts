/// <reference types="node" />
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
    ).rejects.toThrow("didn't download correctly")
    await expect(
      verifyArtifactBlob(await blob, {
        ...artifact,
        pdf_checksum: "0".repeat(64),
      })
    ).rejects.toThrow("didn't download correctly")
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
    ).toContain("delivery not confirmed")
    expect(
      deliveryStatusLabel({ ...record, status: "delivered_confirmed" })
    ).toBe("Delivered")
    expect(deliveryStatusLabel({ ...record, status: "uncertain" })).toContain(
      "check before sending again"
    )
  })
})

describe("quote versus ledger artifact identity", () => {
  it("validates the published offer hash and exact selected output, never substituting the ledger render digest", async () => {
    const { assertArtifactIdentity } = await import("./document-delivery")
    const selection = {
      template: "detailed" as const,
      template_version: 1 as const,
      paper: "a4" as const,
    }
    const artifact: DocumentArtifact = {
      id: "artifact",
      document_id: "quote",
      snapshot_version: 2,
      snapshot_checksum: "a".repeat(64),
      selection,
      pdf_checksum: "c".repeat(64),
      byte_length: 200,
      created_at: record.created_at,
    }
    const expected = {
      documentId: "quote",
      revision: 2,
      checksum: "a".repeat(64),
      selection,
    }
    expect(() => assertArtifactIdentity(artifact, expected)).not.toThrow()
    expect(() =>
      assertArtifactIdentity(artifact, {
        ...expected,
        checksum: "b".repeat(64),
      })
    ).toThrow("document you checked")
    expect(() =>
      assertArtifactIdentity({ ...artifact, snapshot_version: 1 }, expected)
    ).toThrow()
    expect(() =>
      assertArtifactIdentity(
        { ...artifact, document_id: "ledger-document" },
        expected
      )
    ).toThrow()
    expect(() =>
      assertArtifactIdentity(
        { ...artifact, selection: { ...selection, paper: "a5" } },
        expected
      )
    ).toThrow()
  })
})
