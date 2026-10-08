import { useRef, useState } from "react"

import {
  assertArtifactIdentity,
  createDocumentArtifact,
  downloadDocumentArtifact,
  requestPdfDownload,
  verifyArtifactBlob,
  type ArtifactCommand,
  type ArtifactSelection,
} from "@/lib/document-delivery"
import { newIdempotencyKey } from "@/lib/idempotency"
import { sessionRuntime } from "@/lib/session-runtime"
import type { DocumentView } from "@/lib/types"
import { useRetainedCommand } from "@/lib/use-retained-command"

export const PDF_DOWNLOAD_NOTICE =
  "Verified PDF download requested. Artifact bytes preserve this issued snapshot."

/**
 * Verified PDF download of a document's immutable issued snapshot.
 *
 * The artifact request is a retained command: an ambiguous failure keeps the
 * exact command (same key, snapshot version and selection) for an explicit
 * identical retry; a 409 requires an explicit document refresh before any new
 * request. Bytes are downloaded only after the artifact's document, revision,
 * snapshot checksum and selection match what was reviewed, and their size and
 * SHA-256 match the artifact record.
 */
export function useDocumentPdfDownload(
  document: DocumentView,
  onReload: () => Promise<unknown>
) {
  const command = useRetainedCommand((body: ArtifactCommand) =>
    createDocumentArtifact(document.id, body)
  )
  const requested = useRef<ArtifactSelection | null>(null)
  const [downloadError, setDownloadError] = useState<unknown>(null)
  const [notice, setNotice] = useState("")
  const snapshotAvailable = Boolean(
    document.render_document && document.render_document_sha256
  )

  async function complete(
    result: Awaited<ReturnType<typeof command.run>>,
    selection: ArtifactSelection,
    capture: ReturnType<typeof sessionRuntime.capture>
  ) {
    if (!result) return
    try {
      capture.assertCurrent()
      assertArtifactIdentity(result, {
        documentId: document.id,
        revision: document.render_document!.snapshot_version,
        checksum: document.render_document_sha256!,
        selection,
      })
      const blob = await downloadDocumentArtifact(document.id, result.id, {
        assertCurrent: capture.assertCurrent,
        headers: capture.contextKey
          ? { "X-Kawave-Business-Context": capture.contextKey }
          : undefined,
      })
      await verifyArtifactBlob(blob, result)
      capture.assertCurrent()
      requestPdfDownload(
        blob,
        `${document.doc_number}-${result.selection.paper}`
      )
      setNotice(PDF_DOWNLOAD_NOTICE)
    } catch (failure) {
      setDownloadError(failure)
    }
  }

  /** Requests a new artifact, or retries the retained command when uncertain. */
  async function download(selection: ArtifactSelection) {
    if (!document.render_document || !document.render_document_sha256) return
    const capture = sessionRuntime.capture()
    setDownloadError(null)
    setNotice("")
    if (command.uncertain) {
      // Identity is checked against the selection that was actually sent.
      await complete(
        await command.retry(),
        requested.current ?? selection,
        capture
      )
      return
    }
    const body: ArtifactCommand = {
      expected_snapshot_version: document.render_document.snapshot_version,
      selection,
      idempotency_key: newIdempotencyKey("document-artifact"),
    }
    requested.current = selection
    await complete(await command.run(body), selection, capture)
  }

  /** Reloads the document after a conflict, then allows a new request. */
  async function refreshForReview() {
    try {
      await onReload()
      command.reviewed()
    } catch (failure) {
      setDownloadError(failure)
    }
  }

  return {
    download,
    refreshForReview,
    snapshotAvailable,
    /** Command error (request failed, uncertain or conflicted). */
    error: command.error,
    /** Identity, integrity, download or reload failure after the request. */
    downloadError,
    notice,
    pending: command.pending,
    uncertain: command.uncertain,
    /** Selection must not change while pending or uncertain. */
    frozen: command.frozen,
    needsReview: command.needsReview,
    /** Unlocks after a conflict once the caller has reloaded the document. */
    reviewed: command.reviewed,
    clearMessages: () => {
      setDownloadError(null)
      setNotice("")
    },
    setDownloadError,
  }
}

export type DocumentPdfDownload = ReturnType<typeof useDocumentPdfDownload>
