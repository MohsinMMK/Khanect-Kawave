import { HugeiconsIcon } from "@hugeicons/react"
import { ArrowDown01Icon } from "@hugeicons/core-free-icons"
import type { CSSProperties, ReactNode } from "react"

import { MoneyText } from "@/components/money-text"
import { invoiceTotals } from "@/features/sales/invoice-totals"
import { invoiceDueText } from "@/features/invoices/invoice-terms"
import { moneyEqual, moneyPositive, sumMoney } from "@/lib/money"
import { documentDateFacts } from "@/lib/render-document-dates"
import { staffLabel } from "@/lib/staff-labels"
import { customerContactFacts } from "@/features/sales-documents/customer-contact"
import { PaperContactLines } from "@/features/sales-documents/paper-parts"
import { InvoiceItems, type CustomerInvoiceProps } from "./customer-invoice"
import {
  invoiceCustomerLabel,
  invoiceCustomerName,
  invoiceTaxNote,
  invoiceIdentityNote,
  invoiceRecordedAccount,
} from "./invoice-labels"
import "./sales-invoice.css"

function Fact({
  label,
  children,
  wide = false,
}: {
  label: string
  children: ReactNode
  wide?: boolean
}) {
  return (
    <div className={wide ? "invoice-fact invoice-fact-wide" : "invoice-fact"}>
      <dt>{label}</dt>
      <dd dir="auto">{children}</dd>
    </div>
  )
}

/**
 * Staff summary of a posted sales invoice: recorded facts, amounts at posting,
 * the posting timeline and collapsed staff accounting. The page header owns
 * the title, status and actions; the customer paper is rendered separately.
 */
export function SalesInvoice({
  document,
  partyName,
  currentBalance,
  balanceSummary,
  showItems = true,
}: Pick<CustomerInvoiceProps, "document" | "partyName"> & {
  /** Live balance section shown after the amounts at posting. */
  currentBalance?: ReactNode
  /** Short live outstanding fact shown beside due date and terms. */
  balanceSummary?: ReactNode
  /** Items and customer copy; off when the paper preview is shown. */
  showItems?: boolean
}) {
  const totals = invoiceTotals(document)
  const dates = documentDateFacts(document)
  const payments = document.settlements.filter(
    (payment) => payment.method !== "on_account"
  )
  const tender = sumMoney(payments.map((payment) => payment.amount))
  const account = invoiceRecordedAccount(document)
  const showAccount = !moneyEqual(account, "0.00")
  const hasAccounting =
    document.journal_lines.length > 0 ||
    document.lines.some((line) => line.unit_cost !== null)
  const presentation = document.render_document?.presentation
  const customerContact = document.render_document?.customer ?? null
  // Only draw a composition when these posted facts reconcile; never suggest a live balance.
  const showComposition =
    moneyPositive(totals.total) &&
    !tender.startsWith("-") &&
    !account.startsWith("-") &&
    moneyEqual(sumMoney([tender, account]), totals.total)
  const cashWidth = showComposition
    ? Number(
        (BigInt(tender.replace(".", "")) * 10000n) /
          BigInt(totals.total.replace(".", ""))
      ) / 100
    : 0
  return (
    <div className="sales-invoice">
      <section className="invoice-facts" aria-label="Invoice facts">
        <dl>
          <Fact label={invoiceCustomerLabel(document)}>
            <bdi>{invoiceCustomerName(document, partyName)}</bdi>
            <span className="invoice-fact-note">
              {invoiceIdentityNote(document)}
            </span>
          </Fact>
          {customerContactFacts(customerContact).length > 0 ? (
            <Fact label="Customer details" wide>
              <PaperContactLines contact={customerContact} />
            </Fact>
          ) : null}
          <Fact label="Due date and terms">
            {invoiceDueText(document.render_document?.terms)}
            {balanceSummary ? (
              <span className="invoice-fact-note">{balanceSummary}</span>
            ) : null}
          </Fact>
          <Fact label="Date">
            <bdi>{dates.transactionDate}</bdi>
            <span className="invoice-fact-note">
              {dates.transactionDateNote}
            </span>
          </Fact>
          <Fact label="Saved at">
            <bdi>{dates.recordedAt}</bdi>
          </Fact>
          <Fact label="Tax">{invoiceTaxNote(document)}</Fact>
          {presentation?.customer_reference ? (
            <Fact label="Customer reference">
              <bdi>{presentation.customer_reference}</bdi>
            </Fact>
          ) : null}
          {presentation?.customer_notes ? (
            <Fact label="Customer notes" wide>
              <span className="whitespace-pre-line">
                {presentation.customer_notes}
              </span>
            </Fact>
          ) : null}
          {document.memo ? (
            <Fact label="Staff memo" wide>
              {document.memo}
            </Fact>
          ) : null}
        </dl>
      </section>
      <section
        className="invoice-overview"
        aria-label="Invoice totals when saved"
      >
        <div className="invoice-overview-total">
          <h2>Invoice total</h2>
          <p dir="auto">
            <MoneyText value={totals.total} />
          </p>
        </div>
        <div className="invoice-composition">
          <dl>
            <div>
              <dt>Payment</dt>
              <dd>
                <MoneyText value={tender} />
              </dd>
            </div>
            <div>
              <dt>Put on account</dt>
              <dd>
                <MoneyText value={account} />
              </dd>
            </div>
          </dl>
          {showComposition && (
            <div
              className="invoice-payment-bar"
              aria-hidden="true"
              style={{ "--cash-width": `${cashWidth}%` } as CSSProperties}
            >
              <span />
            </div>
          )}
          <p dir="auto">
            Amounts when the invoice was saved, not what is still owed today.
          </p>
        </div>
      </section>
      {currentBalance}
      <div
        className={
          showItems
            ? "invoice-story-grid"
            : "invoice-story-grid invoice-story-grid-single"
        }
      >
        <section
          className="invoice-panel"
          aria-labelledby="invoice-posting-heading"
        >
          <h2 id="invoice-posting-heading">When saved</h2>
          <p dir="auto" className="invoice-muted">
            These entries were saved together with the invoice.
          </p>
          <ol className="invoice-timeline">
            <li>
              <div>
                <h3>Invoice saved</h3>
                <p dir="auto">
                  Saved at: <bdi>{dates.recordedAt}</bdi>
                </p>
              </div>
              <MoneyText value={totals.total} />
            </li>
            {payments.map((payment) => (
              <li key={payment.id}>
                <div>
                  <h3>{staffLabel(payment.method)} recorded</h3>
                  <p dir="auto">
                    {payment.terminal_reference
                      ? `Reference: ${payment.terminal_reference}`
                      : `Method: ${staffLabel(payment.method)}`}
                  </p>
                </div>
                <MoneyText value={payment.amount} />
              </li>
            ))}
            {showAccount && (
              <li>
                <div>
                  <h3>Put on account</h3>
                  <p dir="auto">Amount when saved, not the current balance.</p>
                </div>
                <MoneyText value={account} />
              </li>
            )}
          </ol>
          {payments.length === 0 && !showAccount && (
            <p dir="auto" className="invoice-muted">
              No payments or on-account amount.
            </p>
          )}
          {document.offset_amount &&
            !moneyEqual(document.offset_amount, "0.00") && (
              <p dir="auto" className="invoice-offset">
                Recorded offset: <MoneyText value={document.offset_amount} />
              </p>
            )}
          {hasAccounting && (
            <details className="invoice-accounting">
              <summary>
                Staff accounting
                <HugeiconsIcon icon={ArrowDown01Icon} size={16} />
              </summary>
              <p dir="auto" className="invoice-muted">
                Costs and accounting entries shown for your role.
              </p>
              {document.lines.some((line) => line.unit_cost !== null) && (
                <div className="invoice-staff-table">
                  <table>
                    <caption>Unit costs</caption>
                    <thead>
                      <tr>
                        <th>Line</th>
                        <th>Cost</th>
                      </tr>
                    </thead>
                    <tbody>
                      {document.lines
                        .filter((line) => line.unit_cost !== null)
                        .map((line) => (
                          <tr key={line.line_no}>
                            <td>{line.line_no}</td>
                            <td>
                              <MoneyText value={line.unit_cost!} />
                            </td>
                          </tr>
                        ))}
                    </tbody>
                  </table>
                </div>
              )}
              {document.journal_lines.length > 0 && (
                <div className="invoice-staff-table">
                  <table>
                    <caption>Accounting entries</caption>
                    <thead>
                      <tr>
                        <th>Account</th>
                        <th>Debit</th>
                        <th>Credit</th>
                      </tr>
                    </thead>
                    <tbody>
                      {document.journal_lines.map((line) => (
                        <tr key={line.line_no}>
                          <td>
                            {line.account_id}
                            {line.memo && <small>{line.memo}</small>}
                          </td>
                          <td>
                            <MoneyText value={line.debit} />
                          </td>
                          <td>
                            <MoneyText value={line.credit} />
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </details>
          )}
        </section>
        {showItems ? (
          <section className="invoice-panel" aria-labelledby="invoice-items">
            <h2 id="invoice-items">Items</h2>
            <InvoiceItems document={document} />
            <section
              className="invoice-record-payment"
              aria-label="Payment summary when saved"
            >
              <h3>Payment summary (when saved)</h3>
              <dl>
                <div>
                  <dt>Payment</dt>
                  <dd>
                    <MoneyText value={tender} />
                  </dd>
                </div>
                {showAccount && (
                  <div>
                    <dt>Put on account</dt>
                    <dd>
                      <MoneyText value={account} />
                    </dd>
                  </div>
                )}
              </dl>
              <p dir="auto" className="invoice-muted">
                Amounts when saved, not the current balance.
              </p>
            </section>
          </section>
        ) : null}
      </div>
    </div>
  )
}
