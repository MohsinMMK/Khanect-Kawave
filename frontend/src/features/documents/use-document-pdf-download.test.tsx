import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { act, renderHook } from "@testing-library/react"
import type { ReactNode } from "react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test"

import type {
  ArtifactCommand,
  ArtifactSelection,
  DocumentArtifact,
} from "@/lib/document-delivery"
import { ApiRequestError } from "@/lib/http"
import { sessionRuntime } from "@/lib/session-runtime"
import type { DocumentView } from "@/lib/types"
import {
  PDF_DOWNLOAD_NOTICE,
  useDocumentPdfDownload,
} from "./use-document-pdf-download"

const delivery = vi.hoisted(() => ({
  createDocumentArtifact: vi.fn(),
  downloadDocumentArtifact: vi.fn(),
  verifyArtifactBlob: vi.fn(),
  requestPdfDownload: vi.fn(),
}))
vi.mock("@/lib/document-delivery", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/document-delivery")>()),
  ...delivery,
}))

const CHECKSUM = "c".repeat(64)
const A5_DETAILED: ArtifactSelection = {
  template: "detailed",
  template_version: 1,
  paper: "a5",
}

function sale(overrides: Partial<DocumentView> = {}): DocumentView {
  return {
    id: "sale-1",
    doc_type: "sale",
    status: "posted",
    doc_number: "SI-1",
    period_id: "p1",
    party_id: "customer-1",
    originating_document_id: null,
    linked_document_id: null,
    currency: "QAR",
    memo: "",
    offset_amount: null,
    posted_at: "2026-10-01T09:00:00Z",
    journal_id: "j1",
    tax_status: "not_configured",
    tax_applied: false,
    lines: [],
    journal_lines: [],
    settlements: [],
    original_on_account: "0.00",
    render_document: { snapshot_version: 3 } as DocumentView["render_document"],
    render_document_sha256: CHECKSUM,
    ...overrides,
  }
}

function artifact(
  selection: ArtifactSelection = A5_DETAILED
): DocumentArtifact {
  return {
    id: "artifact-1",
    document_id: "sale-1",
    snapshot_version: 3,
    snapshot_checksum: CHECKSUM,
    selection,
    pdf_checksum: "d".repeat(64),
    byte_length: 4,
    created_at: "2026-10-02T10:00:00Z",
  }
}

function wrapper({ children }: { children: ReactNode }) {
  return (
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { mutations: { retry: false } } })
      }
    >
      {children}
    </QueryClientProvider>
  )
}

function renderDownload(
  document = sale(),
  onReload: () => Promise<unknown> = vi.fn(async () => undefined)
) {
  return renderHook(() => useDocumentPdfDownload(document, onReload), {
    wrapper,
  })
}

beforeEach(() => {
  delivery.downloadDocumentArtifact.mockResolvedValue(new Blob(["%PDF"]))
  delivery.verifyArtifactBlob.mockResolvedValue(undefined)
})
afterEach(() => {
  vi.clearAllMocks()
  sessionRuntime.adopt(null, true)
})

describe("useDocumentPdfDownload", () => {
  it("binds the request to the snapshot and selection and downloads only verified bytes", async () => {
    delivery.createDocumentArtifact.mockResolvedValue(artifact())
    const hook = renderDownload()
    await act(() => hook.result.current.download(A5_DETAILED))
    const [documentId, body] = delivery.createDocumentArtifact.mock
      .calls[0] as [string, ArtifactCommand]
    expect(documentId).toBe("sale-1")
    expect(body).toMatchObject({
      expected_snapshot_version: 3,
      selection: A5_DETAILED,
    })
    expect(body.idempotency_key).toMatch(/document-artifact/)
    expect(delivery.verifyArtifactBlob).toHaveBeenCalledOnce()
    expect(delivery.requestPdfDownload).toHaveBeenCalledWith(
      expect.any(Blob),
      "SI-1-a5"
    )
    expect(hook.result.current.notice).toBe(PDF_DOWNLOAD_NOTICE)
  })

  it("refuses an artifact for another selection before downloading bytes", async () => {
    delivery.createDocumentArtifact.mockResolvedValue(
      artifact({ ...A5_DETAILED, paper: "a4" })
    )
    const hook = renderDownload()
    await act(() => hook.result.current.download(A5_DETAILED))
    expect(delivery.downloadDocumentArtifact).not.toHaveBeenCalled()
    expect(delivery.requestPdfDownload).not.toHaveBeenCalled()
    expect(String(hook.result.current.downloadError)).toMatch(
      /does not match the document you checked/
    )
  })

  it("does not expose bytes that fail integrity verification", async () => {
    delivery.createDocumentArtifact.mockResolvedValue(artifact())
    delivery.verifyArtifactBlob.mockRejectedValue(
      new Error("This PDF didn't download correctly. Try again.")
    )
    const hook = renderDownload()
    await act(() => hook.result.current.download(A5_DETAILED))
    expect(delivery.requestPdfDownload).not.toHaveBeenCalled()
    expect(String(hook.result.current.downloadError)).toMatch(
      /didn.t download correctly/
    )
  })

  it("retries an uncertain request with the identical command and checks the sent selection", async () => {
    delivery.createDocumentArtifact
      .mockRejectedValueOnce(new ApiRequestError("lost response", 0))
      .mockResolvedValueOnce(artifact())
    const hook = renderDownload()
    await act(() => hook.result.current.download(A5_DETAILED))
    expect(hook.result.current.uncertain).toBe(true)
    expect(hook.result.current.frozen).toBe(true)
    expect(delivery.requestPdfDownload).not.toHaveBeenCalled()
    // A different selection cannot replace the retained command.
    await act(() =>
      hook.result.current.download({ ...A5_DETAILED, paper: "thermal" })
    )
    const calls = delivery.createDocumentArtifact.mock.calls as [
      string,
      ArtifactCommand,
    ][]
    expect(calls).toHaveLength(2)
    expect(calls[1][1]).toEqual(calls[0][1])
    expect(hook.result.current.uncertain).toBe(false)
    expect(delivery.requestPdfDownload).toHaveBeenCalledWith(
      expect.any(Blob),
      "SI-1-a5"
    )
  })

  it("requires a document refresh after a conflict before another request", async () => {
    delivery.createDocumentArtifact.mockRejectedValueOnce(
      new ApiRequestError("version conflict", 409, "version_conflict")
    )
    const onReload = vi.fn(async () => undefined)
    const hook = renderDownload(sale(), onReload)
    await act(() => hook.result.current.download(A5_DETAILED))
    expect(hook.result.current.needsReview).toBe(true)
    await act(() => hook.result.current.download(A5_DETAILED))
    expect(delivery.createDocumentArtifact).toHaveBeenCalledOnce()
    await act(() => hook.result.current.refreshForReview())
    expect(onReload).toHaveBeenCalledOnce()
    expect(hook.result.current.needsReview).toBe(false)
  })

  it("keeps the conflict lock when the refresh fails", async () => {
    delivery.createDocumentArtifact.mockRejectedValueOnce(
      new ApiRequestError("version conflict", 409, "version_conflict")
    )
    const hook = renderDownload(
      sale(),
      vi.fn(async () => {
        throw new Error("offline")
      })
    )
    await act(() => hook.result.current.download(A5_DETAILED))
    await act(() => hook.result.current.refreshForReview())
    expect(hook.result.current.needsReview).toBe(true)
    expect(String(hook.result.current.downloadError)).toMatch(/offline/)
  })

  it("sends nothing without an issued snapshot", async () => {
    const hook = renderDownload(sale({ render_document_sha256: undefined }))
    expect(hook.result.current.snapshotAvailable).toBe(false)
    await act(() => hook.result.current.download(A5_DETAILED))
    expect(delivery.createDocumentArtifact).not.toHaveBeenCalled()
  })
})
