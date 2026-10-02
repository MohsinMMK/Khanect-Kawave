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
import { invoiceTotals } from "@/features/sales/invoice-totals"
import { lineIdentityLines, lineQuantityLabel } from "@/lib/line-identity"
import { moneyEqual } from "@/lib/money"
import { documentDateFacts } from "@/lib/render-document-dates"
import { staffLabel } from "@/lib/staff-labels"
import type { DocumentView } from "@/lib/types"
import { invoiceDisplayLines } from "./invoice-lines"

export type InvoicePaper = "a4" | "a5" | "thermal"

export type CustomerInvoiceProps = {
  document: DocumentView
  partyName?: string
  shopName?: string
  template?: DocumentTemplate
  defaults?: { template: DocumentTemplate; paper: InvoicePaper }
  /** Device-local defaults, scoped by server-authorized business and staff. */
  preferenceScope?: string
}

export function InvoiceItems({
  document,
}: Pick<CustomerInvoiceProps, "document">) {
  const documentNumber =
    document.render_document?.document_number ?? document.doc_number
  const totals = invoiceTotals(document)
  const items = invoiceDisplayLines(document)
  return (
    <div className="invoice-items">
      <table>
        <caption className="sr-only">Invoice items</caption>
        <thead>
          <tr className="invoice-repeat-reference">
            <th colSpan={2}>Invoice {documentNumber}</th>
          </tr>
          <tr>
            <th scope="col">Item / quantity</th>
            <th scope="col">Amount</th>
          </tr>
        </thead>
        <tbody>
          {items.length === 0 ? (
            <tr>
              <td colSpan={2}>No item lines recorded.</td>
            </tr>
          ) : (
            items.map((line) => {
              const identity = lineIdentityLines(line)
              return (
                <tr key={line.line_no}>
                  <td>
                    <strong dir="auto">
                      {identity[0] || staffLabel(line.line_kind)}
                    </strong>
                    {identity.slice(1).map((part, index) => (
                      <span
                        className="invoice-item-identity"
                        dir="auto"
                        key={`${index}-${part}`}
                      >
                        {part}
                      </span>
                    ))}
                    <span className="invoice-item-price" dir="ltr">
                      {lineQuantityLabel(line).replace(/\.0+(?=\s|$)/, "")} ×{" "}
                      <MoneyText value={line.unit_price} />
                    </span>
                    {line.pricing ? (
                      <span className="invoice-item-identity no-print">
                        Price source: {line.pricing.source_label}
                        {line.pricing.overridden ? " · override" : ""}
                      </span>
                    ) : null}
                  </td>
                  <td>
                    <MoneyText value={line.line_amount} />
                  </td>
                </tr>
              )
            })
          )}
        </tbody>
      </table>
      <dl className="invoice-item-totals">
        {!moneyEqual(totals.discount, "0.00") && (
          <>
            <div>
              <dt>Subtotal</dt>
              <dd>
                <MoneyText value={totals.subtotal} />
              </dd>
            </div>
            <div>
              <dt>Discount</dt>
              <dd>
                <MoneyText value={totals.discount} />
              </dd>
            </div>
          </>
        )}
        <div className="invoice-item-total">
          <dt>Total</dt>
          <dd>
            <MoneyText value={totals.total} />
          </dd>
        </div>
      </dl>
    </div>
  )
}

/** Customer-only content: deliberately never renders cost, journal or staff actions. */
export function CustomerInvoice({
  document,
  partyName,
  shopName,
  template = "detailed",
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
      <header className="invoice-paper-header">
        <h1 dir="auto">{invoiceIssuerName(document, shopName)}</h1>
        <div>
          <h2>{template === "simple" ? "Receipt" : "Invoice"}</h2>
          <p dir="auto">{documentNumber}</p>
        </div>
      </header>
      <div className="invoice-paper-meta">
        <div>
          <span>{invoiceCustomerLabel(document)}</span>
          <strong dir="auto">{invoiceCustomerName(document, partyName)}</strong>
        </div>
        <div>
          <span>Transaction date</span>
          <strong>
            <bdi>{dates.transactionDate}</bdi>
          </strong>
          <span>{dates.transactionDateNote}</span>
          <span>Recorded at (Qatar)</span>
          <strong>
            <bdi>{dates.recordedAt}</bdi>
          </strong>
        </div>
      </div>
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
          <h2>Payment summary</h2>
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
          <h2>Items</h2>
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
      {snapshot.references.originating_document_id ? (
        <div>
          <strong>Original document</strong>
          <p dir="auto">{snapshot.references.originating_document_id}</p>
        </div>
      ) : null}
    </section>
  )
}
