import { useEffect, useRef, useState } from "react"
import { useQuery } from "@tanstack/react-query"

import { fetchSettings } from "@/lib/api"
import {
  assertArtifactIdentity,
  requestPdfDownload,
  verifyArtifactBlob,
  type ArtifactCommand,
  type ArtifactSelection,
  type DocumentArtifact,
} from "@/lib/document-delivery"
import { newIdempotencyKey } from "@/lib/idempotency"
import { keys } from "@/lib/query-keys"
import {
  createQuoteArtifact,
  downloadQuoteArtifact,
} from "@/lib/quote-approval"
import { sessionRuntime } from "@/lib/session-runtime"
import { useRetainedCommand } from "@/lib/use-retained-command"
import type { QuoteArtifactRevision } from "./quote-delivery-history"

/**
 * Verified PDF download of one frozen quotation revision. The artifact must
 * match this revision's number, offer hash and paper selection, and the blob
 * is checked against the artifact before the browser saves it. An ambiguous
 * failure keeps the original request for an identical retry; a conflict asks
 * staff to review the frozen revision again.
 */
export function useQuotePdfDownload(
  quote: QuoteArtifactRevision,
  onReload: () => Promise<QuoteArtifactRevision>
) {
  // Paper starts at the Invoices & quotes default (A4 without one). Settings
  // that arrive later apply only until staff choose a paper or a download
  // starts, so an explicit choice or a retained request is never changed.
  // Quotation PDFs use the Detailed template only; the style default is
  // for invoices.
  const settings = useQuery({ queryKey: keys.settings, queryFn: fetchSettings })
  const defaultPaper = settings.data?.document_paper_default
  const [paper, setPaperState] = useState<ArtifactSelection["paper"]>(
    () => defaultPaper ?? "a4"
  )
  const paperChosen = useRef(false)
  useEffect(() => {
    if (defaultPaper && !paperChosen.current) setPaperState(defaultPaper)
  }, [defaultPaper])
  const [artifact, setArtifact] = useState<DocumentArtifact | null>(null)
  const [error, setError] = useState<unknown>(null)
  const [notice, setNotice] = useState("")
  const [downloading, setDownloading] = useState(false)
  const lock = useRef(false)
  const selection: ArtifactSelection = {
    template: "detailed",
    template_version: 1,
    paper,
  }
  const command = useRetainedCommand((body: ArtifactCommand) =>
    createQuoteArtifact(quote.quote_id, quote.revision_id, body)
  )

  function setPaper(next: ArtifactSelection["paper"]) {
    paperChosen.current = true
    setPaperState(next)
    setArtifact(null)
    setNotice("")
    setError(null)
  }

  async function download() {
    if (lock.current) return
    lock.current = true
    paperChosen.current = true
    setDownloading(true)
    setError(null)
    setNotice("")
    const capture = sessionRuntime.capture()
    try {
      capture.assertCurrent()
      const result =
        artifact ??
        (command.uncertain
          ? await command.retry()
          : await command.run({
              expected_snapshot_version: quote.revision_number,
              selection,
              idempotency_key: newIdempotencyKey("quote-pdf"),
            }))
      if (!result) return
      capture.assertCurrent()
      // S3's offer hash is the published quote artifact binding, unlike S2 ledger render digests.
      assertArtifactIdentity(result, {
        documentId: quote.quote_id,
        revision: quote.revision_number,
        checksum: quote.snapshot_hash,
        selection,
      })
      setArtifact(result)
      const blob = await downloadQuoteArtifact(
        quote.quote_id,
        quote.revision_id,
        result.id,
        {
          assertCurrent: capture.assertCurrent,
          headers: capture.contextKey
            ? { "X-Kawave-Business-Context": capture.contextKey }
            : undefined,
        }
      )
      await verifyArtifactBlob(blob, result)
      capture.assertCurrent()
      requestPdfDownload(
        blob,
        `${quote.snapshot.quote_number}-revision-${quote.revision_number}-${paper}`
      )
      setNotice(
        "Verified quotation PDF download requested. It preserves this frozen revision."
      )
    } catch (failure) {
      setError(failure)
    } finally {
      lock.current = false
      setDownloading(false)
    }
  }

  async function reviewAgain() {
    try {
      const latest = await onReload()
      if (
        latest.revision_id !== quote.revision_id ||
        latest.snapshot_hash !== quote.snapshot_hash
      )
        throw new Error(
          "The current revision changed. Review the latest quotation before another artifact request."
        )
      setArtifact(null)
      command.reviewed()
      setError(null)
    } catch (failure) {
      setError(failure)
    }
  }

  return {
    paper,
    setPaper,
    download,
    reviewAgain,
    downloading,
    error,
    notice,
    command,
    downloadLabel: downloading
      ? "Preparing quotation PDF…"
      : command.uncertain
        ? "Retry original quotation PDF request"
        : artifact && error
          ? "Retry verified quotation download"
          : "Download quotation PDF",
  }
}
