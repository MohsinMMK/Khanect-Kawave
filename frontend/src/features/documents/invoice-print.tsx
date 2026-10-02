import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select"
import { useEffect, useRef, useState } from "react"
import { createPortal } from "react-dom"
import { HugeiconsIcon } from "@hugeicons/react"
import { PrinterIcon } from "@hugeicons/core-free-icons"

import { Button } from "@/components/ui/button"
import type { DocumentTemplate } from "@/lib/render-document"
import {
  readBrowserDocumentPrintPreference,
  saveBrowserDocumentPrintPreference,
} from "@/lib/document-print-preferences"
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

const paperLabels: Record<InvoicePaper, string> = {
  a4: "A4 · 210 × 297 mm",
  a5: "A5 · 148 × 210 mm",
  thermal: "80 mm thermal receipt",
}

export function InvoicePrint(props: CustomerInvoiceProps) {
  const [preference] = useState(() =>
    readBrowserDocumentPrintPreference(props.preferenceScope ?? "")
  )
  const [paper, setPaper] = useState<InvoicePaper>(
    preference?.paper ?? props.defaults?.paper ?? "a4"
  )
  const [preferenceMessage, setPreferenceMessage] = useState("")
  const [open, setOpen] = useState(false)
  const [template, setTemplate] = useState<DocumentTemplate>(
    props.template ??
      preference?.template ??
      props.defaults?.template ??
      (props.document.party_id ? "detailed" : "simple")
  )
  const printRoot = useRef<HTMLDivElement>(null)
  const pageRule = useRef<HTMLStyleElement>(null)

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
        <DialogTrigger render={<Button type="button" />}>
          <HugeiconsIcon icon={PrinterIcon} data-icon="inline-start" />
          Print receipt
        </DialogTrigger>
        <DialogContent variant="print-preview" showCloseButton={false}>
          <DialogHeader>
            <DialogTitle>Customer print preview</DialogTitle>
            <DialogDescription>
              Choose the paper in your printer. This is the customer copy.
            </DialogDescription>
          </DialogHeader>
          <div className="invoice-print-toolbar">
            <label htmlFor="invoice-template">Document style</label>
            <NativeSelect
              id="invoice-template"
              value={template}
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
                      ? "Print defaults saved for this business in this browser."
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
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => setOpen(false)}
            >
              Close preview
            </Button>
            <Button type="button" onClick={() => void printInvoice()}>
              <HugeiconsIcon icon={PrinterIcon} data-icon="inline-start" />
              Print / Save PDF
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
