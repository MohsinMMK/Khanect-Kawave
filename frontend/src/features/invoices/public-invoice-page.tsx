import { useEffect, useRef, useState, type ReactNode } from "react"
import { createPortal } from "react-dom"
import { Link } from "@tanstack/react-router"
import { HugeiconsIcon } from "@hugeicons/react"
import { Download01Icon, PrinterIcon } from "@hugeicons/core-free-icons"

import { PaymentStatusBadge } from "@/components/document-status-badges"
import { MoneyText } from "@/components/money-text"
import { ErrorAlert, LoadingBlock } from "@/components/query-state"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { WorkspaceTitle } from "@/components/workspace-heading"
import { useCustomerLinkLocation } from "@/hooks/use-customer-link-location"
import { CustomerInvoice } from "@/features/documents/customer-invoice"
import { PaperPreview } from "@/features/sales-documents/paper-preview"
import { downloadPublicInvoicePdf, fetchPublicInvoiceLogo } from "@/lib/api"
import { requestPdfDownload } from "@/lib/document-delivery"
import { ApiRequestError } from "@/lib/http"
import {
  captureInvoiceToken,
  clearInvoiceToken,
  loadPublicInvoiceOnce,
} from "@/lib/public-invoice-link"
import { formatShop } from "@/lib/shop-time"
import type { DocumentIdentity } from "@/lib/render-document"
import type { PublicInvoice } from "@/lib/types"
import { formatDueDate } from "./invoice-terms"
import {
  publicInvoiceDocument,
  publicInvoiceFilename,
  publicPrintPaper,
} from "./public-invoice-model"

/** The uniform "link unavailable" answer (invalid, expired, revoked, reversed). */
function linkUnavailable(failure: unknown): boolean {
  return failure instanceof ApiRequestError && failure.status === 404
}

/**
 * Object URL of the logo frozen in the linked invoice, read with the link's
 * bearer token (never a staff cookie) and only when the snapshot froze one.
 * Null while loading, without a frozen logo, or when it cannot be read; the
 * URL is revoked on change and unmount.
 */
function usePublicInvoiceLogo(
  businessId: string,
  invoiceId: string,
  token: string | null,
  logoSha256: string | undefined
): string | null {
  const [logo, setLogo] = useState<{ key: string; url: string } | null>(null)
  const key = `${businessId}/${invoiceId}/${logoSha256 ?? ""}/${token ?? ""}`
  useEffect(() => {
    if (!token || !logoSha256) return
    const controller = new AbortController()
    let url: string | null = null
    fetchPublicInvoiceLogo(businessId, invoiceId, token, controller.signal)
      .then((blob) => {
        if (!blob || controller.signal.aborted) return
        url = URL.createObjectURL(blob)
        setLogo({ key, url })
      })
      .catch(() => {
        // Branding is optional: the invoice stays readable without it.
      })
    return () => {
      controller.abort()
      if (url) URL.revokeObjectURL(url)
    }
  }, [businessId, invoiceId, token, logoSha256, key])
  return logo?.key === key ? logo.url : null
}

/** Frozen issuer identity from the invoice snapshot, used as page branding. */
function BusinessIdentity({ issuer }: { issuer: DocumentIdentity }) {
  const contacts = [issuer.address, issuer.phone, issuer.email].filter(
    (value): value is string => Boolean(value?.trim())
  )
  return (
    <div className="flex min-w-0 flex-col gap-1">
      {issuer.name ? (
        <p className="text-lg font-medium break-words" dir="auto">
          {issuer.name}
        </p>
      ) : null}
      {issuer.legal_name && issuer.legal_name !== issuer.name ? (
        <p className="text-sm break-words text-muted-foreground" dir="auto">
          {issuer.legal_name}
        </p>
      ) : null}
      {contacts.map((value, index) => (
        <p
          key={index}
          className="text-sm break-words whitespace-pre-line text-muted-foreground"
          dir="auto"
        >
          {value}
        </p>
      ))}
    </div>
  )
}

/** Live payment state as of the business date, beside the frozen paper. */
function PaymentStatusLine({ invoice }: { invoice: PublicInvoice }) {
  const asOf = formatDueDate(invoice.business_date)
  const due = formatDueDate(invoice.due_on)
  const outstanding = <MoneyText value={invoice.outstanding_amount} />
  let sentence: ReactNode
  switch (invoice.payment_state) {
    case "paid":
      sentence = <>Nothing is still owed{asOf ? ` as of ${asOf}` : ""}.</>
      break
    case "overdue":
      sentence = (
        <>
          {outstanding} still owed{asOf ? ` as of ${asOf}` : ""}.
          {due ? ` It was due on ${due}.` : ""}
        </>
      )
      break
    case "unpaid":
    case "partially_paid":
      sentence = (
        <>
          {outstanding} still owed{asOf ? ` as of ${asOf}` : ""}.
          {due ? ` Due ${due}.` : " No due date recorded."}
        </>
      )
      break
    default:
      sentence = <>No balance is shown for this invoice.</>
  }
  return (
    <section
      aria-label="Payment status"
      className="flex min-w-0 flex-col gap-2 sm:flex-row sm:items-center sm:gap-3"
    >
      <span className="inline-flex items-center">
        <span className="sr-only">Payment status: </span>
        <PaymentStatusBadge state={invoice.payment_state} />
      </span>
      <p className="text-sm">{sentence}</p>
    </section>
  )
}

/**
 * Customer invoice link `/i/{business}/{invoice}#token=…`. The fragment token
 * is removed from history immediately, kept in memory and sent only as a
 * bearer header; the page shows the frozen issued paper (with its frozen
 * logo, fetched through the same bearer), the live payment state and the
 * business-default PDF. No staff shell, memo or costs.
 */
export function PublicInvoicePage({
  businessId,
  invoiceId,
}: {
  businessId: string
  invoiceId: string
}) {
  const [token, setToken] = useState(captureInvoiceToken)
  const [invoice, setInvoice] = useState<PublicInvoice | null>(null)
  useCustomerLinkLocation(invoice?.location)
  const [error, setError] = useState<unknown>(null)
  const [unavailable, setUnavailable] = useState(!token)
  const [loading, setLoading] = useState(Boolean(token))
  const [attempt, setAttempt] = useState(0)
  const [pdfPending, setPdfPending] = useState(false)
  const [pdfError, setPdfError] = useState<unknown>(null)
  const currentToken = useRef(token)
  useEffect(() => {
    currentToken.current = token
  })

  function retireLink() {
    clearInvoiceToken()
    setToken(null)
    setInvoice(null)
    setUnavailable(true)
  }

  // Opening another link for the same invoice in this tab only changes the
  // fragment, which does not remount the page: adopt its token. The same
  // link opened again keeps the page and reloads it in place (a token that
  // does not change would not rerun the load).
  useEffect(() => {
    function adoptFragmentToken() {
      if (!window.location.hash) return
      const next = captureInvoiceToken()
      if (!next) return
      if (next === currentToken.current) {
        setAttempt((value) => value + 1)
        return
      }
      currentToken.current = next
      setToken(next)
      setInvoice(null)
      setError(null)
      setPdfError(null)
      setUnavailable(false)
      setLoading(true)
    }
    window.addEventListener("hashchange", adoptFragmentToken)
    return () => window.removeEventListener("hashchange", adoptFragmentToken)
  }, [])

  useEffect(() => {
    if (!token) return
    let current = true
    void loadPublicInvoiceOnce(businessId, invoiceId, token)
      .then((result) => {
        if (!current) return
        if (
          result.invoice_id !== invoiceId ||
          result.business_id !== businessId
        )
          throw new Error("This link does not match the invoice.")
        setInvoice(result)
        setLoading(false)
        setError(null)
      })
      .catch((failure) => {
        if (!current) return
        setLoading(false)
        if (
          failure instanceof ApiRequestError &&
          [400, 401, 403, 404, 410].includes(failure.status)
        ) {
          clearInvoiceToken()
          setToken(null)
          setUnavailable(true)
        } else setError(failure)
      })
    return () => {
      current = false
    }
  }, [businessId, invoiceId, token, attempt])

  async function downloadPdf() {
    if (!token || !invoice || pdfPending) return
    setPdfPending(true)
    setPdfError(null)
    try {
      const blob = await downloadPublicInvoicePdf(businessId, invoiceId, token)
      requestPdfDownload(blob, publicInvoiceFilename(invoice))
    } catch (failure) {
      if (linkUnavailable(failure)) retireLink()
      else setPdfError(failure)
    } finally {
      setPdfPending(false)
    }
  }

  const logoSrc = usePublicInvoiceLogo(
    businessId,
    invoiceId,
    token,
    invoice?.render_document.issuer_presentation?.logo?.sha256
  )
  const document = invoice ? publicInvoiceDocument(invoice) : null
  const printPaper = invoice ? publicPrintPaper(invoice) : "a4"

  return (
    <div className="mx-auto flex w-full max-w-4xl min-w-0 flex-col gap-6 px-4 py-6 sm:px-6">
      <meta name="referrer" content="no-referrer" />
      <header className="flex min-w-0 flex-col gap-4">
        {invoice ? (
          <BusinessIdentity issuer={invoice.render_document.issuer} />
        ) : null}
        <WorkspaceTitle>
          {invoice ? (
            <>
              Invoice <bdi>{invoice.document_number}</bdi>
            </>
          ) : (
            "Invoice"
          )}
        </WorkspaceTitle>
      </header>
      {unavailable ? (
        <Alert>
          <AlertTitle>Invoice link unavailable</AlertTitle>
          <AlertDescription>
            This link is not valid, has expired or is no longer available. Ask
            the shop for a new invoice link.
          </AlertDescription>
        </Alert>
      ) : loading ? (
        <LoadingBlock label="Loading invoice" />
      ) : error ? (
        <ErrorAlert
          error={error}
          title="Invoice unavailable"
          onRetry={() => {
            setLoading(true)
            setError(null)
            setAttempt((value) => value + 1)
          }}
        />
      ) : invoice && document ? (
        <>
          <PaymentStatusLine invoice={invoice} />
          <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
            <Button
              type="button"
              disabled={pdfPending}
              onClick={() => void downloadPdf()}
            >
              <HugeiconsIcon icon={Download01Icon} data-icon="inline-start" />
              {pdfPending ? "Preparing PDF…" : "Download PDF"}
            </Button>
            <Button
              type="button"
              variant="outline"
              onClick={() => window.print()}
            >
              <HugeiconsIcon icon={PrinterIcon} data-icon="inline-start" />
              Print
            </Button>
          </div>
          {pdfError ? (
            <ErrorAlert
              error={pdfError}
              title="PDF unavailable"
              recovery={
                pdfError instanceof ApiRequestError && pdfError.status === 503
                  ? "The PDF cannot be prepared right now. Try again later or print this page."
                  : undefined
              }
              onRetry={() => void downloadPdf()}
              isRetrying={pdfPending}
            />
          ) : null}
          <p className="text-sm text-muted-foreground">
            Link valid until {formatShop(invoice.link_expires_at)}
          </p>
          <PaperPreview label="Invoice">
            <CustomerInvoice
              document={document}
              template={invoice.pdf.template}
              headingLevel={2}
              logoSrc={logoSrc}
            />
          </PaperPreview>
          {createPortal(
            <>
              {/* oxlint-disable-next-line shadcn/no-inline-styles -- Browser print needs an @page size for the invoice paper. */}
              <style>{`@page { size: ${printPaper.toUpperCase()}; margin: ${printPaper === "a4" ? 14 : 11}mm; }`}</style>
              <div
                className={`invoice-print-root invoice-paper invoice-paper-${printPaper}`}
                aria-hidden="true"
                inert
              >
                <CustomerInvoice
                  document={document}
                  template={invoice.pdf.template}
                  logoSrc={logoSrc}
                />
              </div>
            </>,
            window.document.body
          )}
        </>
      ) : null}
      <footer>
        <Button
          role="link"
          nativeButton={false}
          variant="link"
          render={<Link to="/login" />}
        >
          Staff sign in
        </Button>
      </footer>
    </div>
  )
}
