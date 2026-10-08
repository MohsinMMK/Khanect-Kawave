import QRCode from "react-qr-code"
import {
  invoiceCustomerName,
  invoiceCustomerLabel,
  invoiceTaxNote,
  invoiceIssuerName,
  invoiceIdentityNote,
  invoiceRecordedAccount,
} from "./invoice-labels"
import type { DocumentTemplate, DocumentIdentity } from "@/lib/render-document"

import { MoneyText } from "@/components/money-text"
import {
  PaperDateFacts,
  PaperHeader,
  PaperHeading,
  PaperItemsTable,
  PaperMeta,
  PaperTotals,
  type PaperHeadingLevel,
} from "@/features/sales-documents/paper-parts"
import { invoiceTotals } from "@/features/sales/invoice-totals"
import { moneyEqual } from "@/lib/money"
import { documentDateFacts } from "@/lib/render-document-dates"
import { staffLabel } from "@/lib/staff-labels"
import type { DocumentView } from "@/lib/types"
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
}

export function InvoiceItems({
  document,
}: Pick<CustomerInvoiceProps, "document">) {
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
}: CustomerInvoiceProps) {
  const documentNumber =
    document.render_document?.document_number ?? document.doc_number
  const totals = invoiceTotals(document)
  const dates = documentDateFacts(document)
  const recordedAccount = invoiceRecordedAccount(document)
  const payments = document.settlements.filter(
    (item) => item.method !== "on_account"
  )
  return (
    <article className="customer-invoice" aria-label="Customer invoice">
      <PaperHeader
        issuerName={invoiceIssuerName(document, shopName)}
        title={template === "simple" ? "Receipt" : "Invoice"}
        documentNumber={documentNumber}
        headingLevel={headingLevel}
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
      {template === "detailed" && document.render_document ? (
        <InvoiceSnapshotDetails document={document} />
      ) : null}
      {document.status !== "posted" && (
        <p dir="auto" className="invoice-paper-status">
          Status: {staffLabel(document.status)}
        </p>
      )}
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
      <footer className="invoice-paper-footer">
        <QRCode
          value={documentNumber}
          size={80}
          title={`Invoice reference ${documentNumber}`}
        />
        <div>
          <strong>Keep this invoice for your records.</strong>
          <p dir="auto">Invoice reference: {documentNumber}</p>
        </div>
      </footer>
    </article>
  )
}

function IdentityContact({ identity }: { identity: DocumentIdentity | null }) {
  if (!identity) return null
  return (
    <div>
      {identity.legal_name ? (
        <p dir="auto">Legal name: {identity.legal_name}</p>
      ) : null}
      {identity.contact_name ? (
        <p dir="auto">
          {identity.entity_type === "company" ? "Contact person" : "Contact"}:{" "}
          {identity.contact_name}
        </p>
      ) : null}
      {identity.address ? (
        <p dir="auto" className="whitespace-pre-line">
          {identity.address}
        </p>
      ) : null}
      {identity.phone ? <p dir="auto">{identity.phone}</p> : null}
      {identity.email ? <p dir="auto">{identity.email}</p> : null}
    </div>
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
      aria-label="Details recorded at issue"
    >
      <div>
        <strong>Business contact</strong>
        <IdentityContact identity={snapshot.issuer} />
      </div>
      {snapshot.customer ? (
        <div>
          <strong>Customer contact</strong>
          <IdentityContact identity={snapshot.customer} />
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
          <strong>Customer PO / reference</strong>
          <p dir="auto">{snapshot.accepted_offer.customer_reference}</p>
        </div>
      ) : null}
      {snapshot.accepted_offer?.offered_terms ? (
        <div>
          <strong>Accepted quotation terms</strong>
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
