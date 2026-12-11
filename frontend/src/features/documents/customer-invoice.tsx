import QRCode from "react-qr-code"
import {
  invoiceCustomerName,
  invoiceCustomerLabel,
  invoiceTaxNote,
  invoiceIssuerName,
  invoiceIdentityNote,
  invoiceRecordedAccount,
  orderServiceText,
} from "./invoice-labels"
import type { DocumentTemplate } from "@/lib/render-document"

import { MoneyText } from "@/components/money-text"
import {
  PaperContactLines,
  PaperDateFacts,
  PaperHeader,
  PaperHeading,
  PaperItemsTable,
  PaperMeta,
  PaperPresentationSections,
  PaperTotals,
  type PaperHeadingLevel,
} from "@/features/sales-documents/paper-parts"
import { customerContactFacts } from "@/features/sales-documents/customer-contact"
import { frozenPaperPresentation } from "@/features/sales-documents/document-branding"
import { frozenDocumentAppearance } from "@/features/sales-documents/document-look"
import { invoiceTotals } from "@/features/sales/invoice-totals"
import { isCancelledDocument } from "@/lib/document-status"
import { moneyEqual } from "@/lib/money"
import { documentDateFacts } from "@/lib/render-document-dates"
import { staffLabel } from "@/lib/staff-labels"
import type { DocumentView } from "@/lib/types"
import { InvoiceLookPaper } from "./invoice-look-paper"
import { invoicePaperRows } from "./invoice-lines"

export type InvoicePaper = "a4" | "a5" | "thermal"

export type CustomerInvoiceProps = {
  document: DocumentView
  partyName?: string
  shopName?: string
  template?: DocumentTemplate
  defaults?: { template: DocumentTemplate; paper: InvoicePaper }
  /** Device-local defaults, scoped by server-authorized business and staff. */
  preferenceScope?: string
  /**
   * Level of the paper's issuer heading. Embedded previews pass 2 so the page
   * keeps a single level-one heading; section headings follow one level down.
   */
  headingLevel?: PaperHeadingLevel
  /**
   * Frozen-logo source override. Staff pages omit it (the staff asset URL is
   * used); the anonymous public page passes its bearer-fetched object URL, or
   * null while none is available so no staff-only URL is requested.
   */
  logoSrc?: string | null
}

function InvoiceItems({ document }: Pick<CustomerInvoiceProps, "document">) {
  const documentNumber =
    document.render_document?.document_number ?? document.doc_number
  const totals = invoiceTotals(document)
  return (
    <div className="invoice-items">
      <PaperItemsTable
        caption="Invoice items"
        reference={`Invoice ${documentNumber}`}
        rows={invoicePaperRows(document)}
        emptyText="No item lines recorded."
      />
      <PaperTotals
        subtotal={totals.subtotal}
        discount={totals.discount}
        total={totals.total}
        serviceCharge={totals.service_charge}
        serviceChargePercent={totals.service_charge_percent}
        tip={totals.tip}
      />
    </div>
  )
}

/** Customer-only content: deliberately never renders cost, journal or staff actions. */
export function CustomerInvoice({
  document,
  partyName,
  shopName,
  template = "detailed",
  headingLevel = 1,
  logoSrc,
}: CustomerInvoiceProps) {
  const documentNumber =
    document.render_document?.document_number ?? document.doc_number
  const totals = invoiceTotals(document)
  const dates = documentDateFacts(document)
  const recordedAccount = invoiceRecordedAccount(document)
  const payments = document.settlements.filter(
    (item) => item.method !== "on_account"
  )
  // Frozen at issue (0079); absent → the paper renders exactly as before.
  const frozen = document.render_document?.issuer_presentation
  const presentation = frozenPaperPresentation(frozen, logoSrc)
  // A look frozen with the invoice (template v2) draws the new paper, as
  // the PDF does whatever the Simple/Detailed choice; invoices without one
  // keep this paper unchanged.
  const appearance = frozenDocumentAppearance(document)
  if (appearance)
    return (
      <InvoiceLookPaper
        document={document}
        appearance={appearance}
        partyName={partyName}
        shopName={shopName}
        presentation={presentation}
        headingLevel={headingLevel}
      />
    )
  return (
    <article className="customer-invoice" aria-label="Customer invoice">
      <PaperHeader
        issuerName={invoiceIssuerName(document, shopName)}
        title={template === "simple" ? "Receipt" : "Invoice"}
        documentNumber={documentNumber}
        headingLevel={headingLevel}
        logoSrc={presentation?.logoSrc}
      />
      <PaperMeta
        customerLabel={invoiceCustomerLabel(document)}
        customerName={invoiceCustomerName(document, partyName)}
      >
        <PaperDateFacts
          transactionDate={dates.transactionDate}
          transactionDateNote={dates.transactionDateNote}
          recordedAt={dates.recordedAt}
        />
      </PaperMeta>
      <p className="invoice-paper-note">{invoiceIdentityNote(document)}</p>
      <OrderServiceFacts document={document} />
      {template === "detailed" && document.render_document ? (
        <InvoiceSnapshotDetails document={document} />
      ) : null}
      {template === "simple" && frozen?.receipt_shows_reference_notes ? (
        <ReceiptReferenceNotes document={document} />
      ) : null}
      {/* A cancel keeps the sale posted and sets `reversed`. */}
      {isCancelledDocument(document) ? (
        <p dir="auto" className="invoice-paper-status">
          Status: Cancelled
        </p>
      ) : document.status !== "posted" ? (
        <p dir="auto" className="invoice-paper-status">
          Status: {staffLabel(document.status)}
        </p>
      ) : null}
      <div className="invoice-paper-columns">
        <section
          className="invoice-paper-payments"
          aria-label="Payment summary"
        >
          <PaperHeading level={headingLevel + 1}>Payment summary</PaperHeading>
          <p dir="auto" className="invoice-paper-total-label">
            Invoice total
          </p>
          <p dir="auto" className="invoice-paper-total">
            <MoneyText value={totals.total} />
          </p>
          <dl>
            {payments.map((payment) => (
              <div key={payment.id}>
                <dt>{staffLabel(payment.method)} received</dt>
                <dd>
                  <MoneyText value={payment.amount} />
                </dd>
                {payment.terminal_reference && (
                  <dd className="invoice-paper-reference">
                    Reference: {payment.terminal_reference}
                  </dd>
                )}
              </div>
            ))}
            {!moneyEqual(recordedAccount, "0.00") && (
              <div>
                <dt>On account at sale</dt>
                <dd>
                  <MoneyText value={recordedAccount} />
                </dd>
              </div>
            )}
          </dl>
          {payments.length === 0 && moneyEqual(recordedAccount, "0.00") && (
            <p dir="auto">No payment recorded.</p>
          )}
          <p dir="auto" className="invoice-paper-note">
            Amounts recorded at sale. Later payments are not included.
          </p>
        </section>
        <section className="invoice-paper-items" aria-label="Purchased items">
          <PaperHeading level={headingLevel + 1}>Items</PaperHeading>
          <InvoiceItems document={document} />
          <p dir="auto" className="invoice-paper-note">
            {invoiceTaxNote(document)}
          </p>
        </section>
      </div>
      {presentation ? (
        <PaperPresentationSections
          paymentDetails={presentation.paymentDetails}
          returnPolicy={presentation.returnPolicy}
          headingLevel={headingLevel + 1}
        />
      ) : null}
      <footer className="invoice-paper-footer">
        <QRCode
          value={documentNumber}
          size={80}
          title={`Invoice reference ${documentNumber}`}
        />
        <div>
          <strong>Keep this invoice for your records.</strong>
          {presentation?.footerText ? (
            <p dir="auto" className="invoice-paper-footer-text">
              {presentation.footerText}
            </p>
          ) : null}
          <p dir="auto">Invoice reference: {documentNumber}</p>
        </div>
      </footer>
    </article>
  )
}

/** Café order facts frozen at posting (0120), on both templates. */
function OrderServiceFacts({ document }: { document: DocumentView }) {
  const service = document.render_document?.service
  if (!service) return null
  return (
    <section
      className="invoice-paper-meta invoice-paper-details"
      aria-label="Order"
    >
      <div>
        <strong>Order {service.order_number}</strong>
        <p dir="auto">{orderServiceText(service)}</p>
      </div>
    </section>
  )
}

/**
 * Simple receipt opt-in frozen with the sale: the customer's own reference
 * and notes only (never accepted-offer or terms facts), as on the PDF.
 */
function ReceiptReferenceNotes({ document }: { document: DocumentView }) {
  const presentation = document.render_document?.presentation
  if (!presentation?.customer_reference && !presentation?.customer_notes)
    return null
  return (
    <section
      className="invoice-paper-meta invoice-paper-details"
      aria-label="Customer reference and notes"
    >
      {presentation.customer_reference ? (
        <div>
          <strong>Customer reference</strong>
          <p dir="auto">{presentation.customer_reference}</p>
        </div>
      ) : null}
      {presentation.customer_notes ? (
        <div>
          <strong>Notes</strong>
          <p dir="auto" className="whitespace-pre-line">
            {presentation.customer_notes}
          </p>
        </div>
      ) : null}
    </section>
  )
}

function InvoiceSnapshotDetails({ document }: { document: DocumentView }) {
  const snapshot = document.render_document
  if (!snapshot) return null
  const hasTerms =
    snapshot.terms.payment_terms_days !== null || snapshot.terms.due_on !== null
  return (
    <section
      className="invoice-paper-meta invoice-paper-details"
      aria-label="Details when saved"
    >
      {customerContactFacts(snapshot.issuer).length > 0 ? (
        <div>
          <strong>Shop contact</strong>
          <PaperContactLines contact={snapshot.issuer} />
        </div>
      ) : null}
      {customerContactFacts(snapshot.customer).length > 0 ? (
        <div>
          <strong>Customer contact</strong>
          <PaperContactLines contact={snapshot.customer} />
        </div>
      ) : null}
      {hasTerms ? (
        <div>
          <strong>Payment terms</strong>
          {snapshot.terms.payment_terms_days !== null ? (
            <p>{snapshot.terms.payment_terms_days} days</p>
          ) : null}
          {snapshot.terms.due_on ? <p>Due {snapshot.terms.due_on}</p> : null}
        </div>
      ) : null}
      {snapshot.accepted_offer?.customer_reference ? (
        <div>
          <strong>Customer order number</strong>
          <p dir="auto">{snapshot.accepted_offer.customer_reference}</p>
        </div>
      ) : null}
      {snapshot.accepted_offer?.offered_terms ? (
        <div>
          <strong>Terms you accepted</strong>
          <p dir="auto" className="whitespace-pre-line">
            {snapshot.accepted_offer.offered_terms}
          </p>
        </div>
      ) : null}
      {snapshot.presentation?.customer_reference ? (
        <div>
          <strong>Customer reference</strong>
          <p dir="auto">{snapshot.presentation.customer_reference}</p>
        </div>
      ) : null}
      {snapshot.presentation?.customer_notes ? (
        <div>
          <strong>Notes</strong>
          <p dir="auto" className="whitespace-pre-line">
            {snapshot.presentation.customer_notes}
          </p>
        </div>
      ) : null}
      {snapshot.references.originating_document_id ? (
        <div>
          <strong>Original document</strong>
          <p dir="auto">{snapshot.references.originating_document_id}</p>
        </div>
      ) : null}
    </section>
  )
}
