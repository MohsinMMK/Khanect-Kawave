import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select"
import { useEffect, useId, useRef, useState } from "react"
import { createPortal } from "react-dom"
import { HugeiconsIcon } from "@hugeicons/react"
import { Download01Icon, PrinterIcon } from "@hugeicons/core-free-icons"

import { ErrorAlert } from "@/components/query-state"
import { Button } from "@/components/ui/button"
import type { DocumentTemplate } from "@/lib/render-document"
import { saveBrowserDocumentPrintPreference } from "@/lib/document-print-preferences"
import { PDF_NOT_READY_MESSAGE } from "@/lib/plain-messages"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog"
import {
  CustomerInvoice,
  type CustomerInvoiceProps,
  type InvoicePaper,
} from "./customer-invoice"
import { initialPrintChoice } from "./print-choice"
import {
  useDocumentPdfDownload,
  type DocumentPdfDownload,
} from "./use-document-pdf-download"
// The dialog, paper and hidden print copy are styled here; pages such as the
// invoice register open this dialog without rendering a SalesInvoice.
import "./sales-invoice.css"

const paperLabels: Record<InvoicePaper, string> = {
  a4: "A4 · 210 × 297 mm",
  a5: "A5 · 148 × 210 mm",
  thermal: "80 mm thermal receipt",
}

/** Verified PDF download offered beside browser print. */
export type InvoicePrintPdf = {
  canExport: boolean
  onReload: () => Promise<unknown>
}

/**
 * Where the trigger sits: a page header (icon only on phones) or a sheet
 * footer beside other default-size actions (always labelled).
 */
export type InvoicePrintTrigger = "header" | "footer"

export type InvoicePrintProps = CustomerInvoiceProps & {
  /** Adds "Download PDF" using the same template and paper. */
  pdf?: InvoicePrintPdf
  trigger?: InvoicePrintTrigger
}

/**
 * The single Print / PDF dialog: one template and paper choice drives the
 * preview, browser printing and (when permitted) the verified server PDF.
 */
export function InvoicePrint({
  pdf,
  trigger = "header",
  ...props
}: InvoicePrintProps) {
  return pdf ? (
    <InvoicePrintWithPdf {...props} pdf={pdf} trigger={trigger} />
  ) : (
    <InvoicePrintDialog {...props} trigger={trigger} />
  )
}

function InvoicePrintWithPdf({
  pdf,
  ...props
}: CustomerInvoiceProps & {
  pdf: InvoicePrintPdf
  trigger: InvoicePrintTrigger
}) {
  // Owned outside the dialog content so an uncertain request survives closing.
  const download = useDocumentPdfDownload(props.document, pdf.onReload)
  return (
    <InvoicePrintDialog
      {...props}
      pdfDownload={pdf.canExport ? download : undefined}
      pdfUnavailableReason={
        pdf.canExport
          ? undefined
          : "Your role cannot download PDFs. Print is still available."
      }
    />
  )
}

function InvoicePrintDialog({
  pdfDownload,
  pdfUnavailableReason,
  trigger,
  ...props
}: CustomerInvoiceProps & {
  pdfDownload?: DocumentPdfDownload
  pdfUnavailableReason?: string
  trigger: InvoicePrintTrigger
}) {
  const [initial] = useState(() => initialPrintChoice(props))
  const [paper, setPaper] = useState<InvoicePaper>(initial.paper)
  const [template, setTemplate] = useState<DocumentTemplate>(initial.template)
  const [preferenceMessage, setPreferenceMessage] = useState("")
  const [open, setOpen] = useState(false)
  const printRoot = useRef<HTMLDivElement>(null)
  const pageRule = useRef<HTMLStyleElement>(null)
  const pdfReasonId = useId()
  const selectionFrozen = Boolean(pdfDownload?.frozen)

  useEffect(() => {
    let active = true
    function updatePage() {
      if (
        !active ||
        !pageRule.current ||
        !printRoot.current ||
        window.matchMedia?.("print")?.matches
      )
        return
      if (paper !== "thermal") {
        pageRule.current.textContent = `@page { size: ${paper.toUpperCase()}; margin: ${paper === "a4" ? 14 : 11}mm; @bottom-right { content: counter(page) " / " counter(pages); font-family: sans-serif; font-size: 8pt; color: #555; } }`
        return
      }
      // The offscreen customer copy uses the same fixed-width typography as print.
      // Its measurement includes 4 mm padding at each end; allow 2 mm for rounding.
      const height = Math.max(
        80,
        Math.ceil((printRoot.current.scrollHeight * 25.4) / 96) + 2
      )
      pageRule.current.textContent = `@page { size: 80mm ${height}mm; margin: 4mm; }`
    }
    updatePage()
    void document.fonts?.ready.then(updatePage)
    const observer =
      typeof ResizeObserver === "undefined"
        ? undefined
        : new ResizeObserver(updatePage)
    if (printRoot.current) observer?.observe(printRoot.current)
    window.addEventListener("afterprint", updatePage)
    return () => {
      active = false
      observer?.disconnect()
      window.removeEventListener("afterprint", updatePage)
    }
  }, [paper, template, props.document])

  async function printInvoice() {
    await document.fonts?.ready
    window.print()
  }

  return (
    <>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogTrigger
          render={
            <Button
              type="button"
              variant="outline"
              size={trigger === "header" ? "header-action" : "default"}
            />
          }
        >
          <HugeiconsIcon
            icon={PrinterIcon}
            aria-hidden="true"
            data-icon={trigger === "footer" ? "inline-start" : undefined}
          />
          <span className={trigger === "header" ? "max-sm:sr-only" : undefined}>
            Print / PDF
          </span>
        </DialogTrigger>
        <DialogContent variant="print-preview" showCloseButton={false}>
          <DialogHeader>
            <DialogTitle>Print / PDF</DialogTitle>
            <DialogDescription>
              This is the customer copy. The style and paper you choose apply to
              printing and to the PDF.
            </DialogDescription>
          </DialogHeader>
          <div className="invoice-print-toolbar">
            <label htmlFor="invoice-template">Document style</label>
            <NativeSelect
              id="invoice-template"
              value={template}
              disabled={selectionFrozen}
              onChange={(event) => {
                const next = event.target.value
                if (next === "simple" || next === "detailed") setTemplate(next)
              }}
            >
              <NativeSelectOption value="simple">
                Simple receipt
              </NativeSelectOption>
              <NativeSelectOption value="detailed">
                Detailed invoice
              </NativeSelectOption>
            </NativeSelect>
            <label htmlFor="invoice-paper">Paper size</label>
            <NativeSelect
              id="invoice-paper"
              value={paper}
              disabled={selectionFrozen}
              onChange={(event) => {
                const next = event.target.value
                if (next === "a4" || next === "a5" || next === "thermal")
                  setPaper(next)
              }}
            >
              {Object.entries(paperLabels).map(([value, label]) => (
                <NativeSelectOption key={value} value={value}>
                  {label}
                </NativeSelectOption>
              ))}
            </NativeSelect>
            <p>
              {paper === "thermal"
                ? "80 mm roll · length follows the invoice"
                : "Print at actual size · turn off browser headers and footers"}
            </p>
            {props.preferenceScope ? (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => {
                  const saved = saveBrowserDocumentPrintPreference(
                    props.preferenceScope!,
                    { template, paper }
                  )
                  setPreferenceMessage(
                    saved
                      ? "Print defaults saved for this shop in this browser."
                      : "Browser storage is unavailable. Your current print choices still apply."
                  )
                }}
              >
                Use as print defaults
              </Button>
            ) : null}
            {preferenceMessage ? (
              <p role="status">{preferenceMessage}</p>
            ) : null}
          </div>
          <div
            className="invoice-print-preview"
            tabIndex={0}
            role="region"
            aria-label="Scrollable invoice preview"
          >
            <div className={`invoice-paper invoice-paper-${paper}`}>
              <CustomerInvoice {...props} template={template} />
            </div>
          </div>
          {pdfDownload ? <PdfDownloadStatus download={pdfDownload} /> : null}
          {pdfUnavailableReason ? (
            <p id={pdfReasonId} className="text-sm text-muted-foreground">
              {pdfUnavailableReason}
            </p>
          ) : null}
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => setOpen(false)}
            >
              Close
            </Button>
            {pdfDownload || pdfUnavailableReason ? (
              <Button
                type="button"
                variant="outline"
                aria-describedby={
                  pdfUnavailableReason ? pdfReasonId : undefined
                }
                disabled={
                  !pdfDownload ||
                  !pdfDownload.snapshotAvailable ||
                  pdfDownload.pending ||
                  pdfDownload.needsReview
                }
                onClick={() =>
                  void pdfDownload?.download({
                    template,
                    template_version: 1,
                    paper,
                  })
                }
              >
                <HugeiconsIcon icon={Download01Icon} data-icon="inline-start" />
                {pdfDownload?.pending
                  ? "Preparing…"
                  : pdfDownload?.uncertain
                    ? "Try again"
                    : "Download PDF"}
              </Button>
            ) : null}
            <Button type="button" onClick={() => void printInvoice()}>
              <HugeiconsIcon icon={PrinterIcon} data-icon="inline-start" />
              Print
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      {createPortal(
        <>
          {/* oxlint-disable-next-line shadcn/no-inline-styles -- The selected paper and measured thermal length require runtime @page dimensions. */}
          <style ref={pageRule} />
          <div
            ref={printRoot}
            className={`invoice-print-root invoice-paper invoice-paper-${paper}`}
            aria-hidden="true"
            inert
          >
            <CustomerInvoice {...props} template={template} />
          </div>
        </>,
        document.body
      )}
    </>
  )
}

function PdfDownloadStatus({ download }: { download: DocumentPdfDownload }) {
  return (
    <div className="flex flex-col gap-3">
      {download.error ? (
        <ErrorAlert
          error={download.error}
          recovery={
            download.uncertain
              ? PDF_NOT_READY_MESSAGE
              : download.needsReview
                ? "Reload the document and check it before continuing."
                : undefined
          }
        />
      ) : null}
      {download.downloadError ? (
        <ErrorAlert
          error={download.downloadError}
          title="PDF download unavailable"
        />
      ) : null}
      {download.notice ? (
        <p role="status" className="text-sm">
          {download.notice}
        </p>
      ) : null}
      {download.needsReview ? (
        <Button
          type="button"
          variant="outline"
          className="self-start"
          onClick={() => void download.refreshForReview()}
        >
          Reload document
        </Button>
      ) : null}
      {!download.snapshotAvailable ? (
        <p className="text-sm text-muted-foreground">
          The saved copy is unavailable. Reload the document before requesting a
          PDF.
        </p>
      ) : null}
    </div>
  )
}
