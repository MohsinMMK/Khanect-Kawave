import { HugeiconsIcon } from "@hugeicons/react"
import { ArrowDown01Icon, UserIcon } from "@hugeicons/core-free-icons"
import { Link } from "@tanstack/react-router"
import type { CSSProperties } from "react"

import { CopyableId } from "@/components/copyable-id"
import { MoneyText } from "@/components/money-text"
import { Badge } from "@/components/ui/badge"
import { Button, buttonVariants } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { invoiceTotals } from "@/features/sales/invoice-totals"
import { moneyEqual, moneyPositive, sumMoney } from "@/lib/money"
import { documentDateFacts } from "@/lib/render-document-dates"
import { staffLabel } from "@/lib/staff-labels"
import { InvoiceItems, type CustomerInvoiceProps } from "./customer-invoice"
import {
  invoiceCustomerName,
  invoiceTaxNote,
  invoiceIdentityNote,
  invoiceRecordedAccount,
} from "./invoice-labels"
import { InvoicePrint } from "./invoice-print"
import "./sales-invoice.css"

export function SalesInvoice({
  document,
  partyName,
  shopName,
  preferenceScope,
  defaults,
  onReverse,
}: CustomerInvoiceProps & { onReverse?: () => void }) {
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
      <header className="invoice-screen-header">
        <div>
          <div className="invoice-heading-row">
            <h1>Invoice {document.doc_number}</h1>
            <Badge variant="secondary">{staffLabel(document.status)}</Badge>
          </div>
          <p dir="auto">
            Transaction date: <bdi>{dates.transactionDate}</bdi>
          </p>
          <p dir="auto">{dates.transactionDateNote}</p>
          <p dir="auto">
            Recorded at (Qatar): <bdi>{dates.recordedAt}</bdi> ·{" "}
            <bdi>{invoiceTaxNote(document)}</bdi>
          </p>
        </div>
        <div className="invoice-header-actions">
          <InvoicePrint
            key={`${preferenceScope ?? "unscoped"}:${document.id}`}
            document={document}
            defaults={defaults}
            partyName={partyName}
            shopName={shopName}
            preferenceScope={preferenceScope}
          />
          {onReverse && (
            <DropdownMenu>
              <DropdownMenuTrigger
                render={<Button type="button" variant="outline" />}
              >
                More
                <HugeiconsIcon icon={ArrowDown01Icon} data-icon="inline-end" />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem variant="destructive" onClick={onReverse}>
                  Reverse invoice
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          )}
        </div>
      </header>
      <section
        className="invoice-overview"
        aria-label="Invoice totals at posting"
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
              <dt>Recorded payment</dt>
              <dd>
                <MoneyText value={tender} />
              </dd>
            </div>
            <div>
              <dt>On account at posting</dt>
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
          <p dir="auto">Amounts at posting, not today’s outstanding balance.</p>
        </div>
      </section>
      <div className="invoice-story-grid">
        <section
          className="invoice-panel"
          aria-labelledby="invoice-posting-heading"
        >
          <h2 id="invoice-posting-heading">At posting</h2>
          <p dir="auto" className="invoice-muted">
            These entries belong to the same invoice posting.
          </p>
          <ol className="invoice-timeline">
            <li>
              <div>
                <h3>Invoice posted</h3>
                <p dir="auto">
                  Recorded at (Qatar): <bdi>{dates.recordedAt}</bdi>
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
                  <h3>On account recorded</h3>
                  <p dir="auto">Historical amount, not current balance.</p>
                </div>
                <MoneyText value={account} />
              </li>
            )}
          </ol>
          {payments.length === 0 && !showAccount && (
            <p dir="auto" className="invoice-muted">
              No recorded payments or on-account amount.
            </p>
          )}
          {document.offset_amount &&
            !moneyEqual(document.offset_amount, "0.00") && (
              <p dir="auto" className="invoice-offset">
                Recorded offset: <MoneyText value={document.offset_amount} />
              </p>
            )}
          {document.party_id && (
            <div className="invoice-next-step">
              <h3>Customer payments</h3>
              <p dir="auto">Open this customer’s payment workspace.</p>
              <Link
                className={buttonVariants({ variant: "outline" })}
                to="/money"
                search={{ task: "receipt", party: document.party_id }}
              >
                Customer payments
              </Link>
            </div>
          )}
          {hasAccounting && (
            <details className="invoice-accounting">
              <summary>
                Staff accounting
                <HugeiconsIcon icon={ArrowDown01Icon} size={16} />
              </summary>
              <p dir="auto" className="invoice-muted">
                Posted costs and journal entries supplied for your role.
              </p>
              {document.lines.some((line) => line.unit_cost !== null) && (
                <div className="invoice-staff-table">
                  <table>
                    <caption>Recorded unit costs</caption>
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
                    <caption>Posted journal</caption>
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
        <section
          className="invoice-panel"
          aria-label="Customer and invoice items"
        >
          <div className="invoice-customer">
            <HugeiconsIcon icon={UserIcon} size={24} />
            <div>
              <h2>Customer</h2>
              <p dir="auto">
                {invoiceCustomerName(document, partyName)}
                <span>{invoiceIdentityNote(document)}</span>
              </p>
            </div>
          </div>
          <div className="invoice-customer-actions">
            {document.party_id && (
              <Link
                className={buttonVariants({ variant: "outline" })}
                to="/parties/$partyId"
                params={{ partyId: document.party_id }}
              >
                View customer
              </Link>
            )}
            {document.status === "posted" && (
              <Link
                className={buttonVariants({ variant: "outline" })}
                to="/invoices"
                search={{ returnFor: document.id }}
              >
                Start return
              </Link>
            )}
          </div>
          <h2>Items</h2>
          <InvoiceItems document={document} />
          <section
            className="invoice-record-payment"
            aria-label="Payment summary at posting"
          >
            <h3>Payment summary (at posting)</h3>
            <dl>
              <div>
                <dt>Recorded payment</dt>
                <dd>
                  <MoneyText value={tender} />
                </dd>
              </div>
              {showAccount && (
                <div>
                  <dt>On account at posting</dt>
                  <dd>
                    <MoneyText value={account} />
                  </dd>
                </div>
              )}
            </dl>
            <p dir="auto" className="invoice-muted">
              Historical amounts, not current balance.
            </p>
          </section>
          {document.memo && (
            <p dir="auto" className="invoice-memo">
              {document.memo}
            </p>
          )}
          <footer className="invoice-record-footer">
            <span>Invoice code: {document.doc_number}</span>
            <CopyableId value={document.id} label="Document ID" />
          </footer>
        </section>
      </div>
    </div>
  )
}
