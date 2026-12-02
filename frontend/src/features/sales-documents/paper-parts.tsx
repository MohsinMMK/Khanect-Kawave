/**
 * Presentational parts of the customer document paper, shared by the posted
 * `CustomerInvoice` and unposted draft previews. They render the exact markup
 * styled by `features/documents/sales-invoice.css`; callers supply already
 * resolved labels and amounts.
 */
import type { ReactNode } from "react"
import { MoneyText } from "@/components/money-text"
import { moneyEqual, plainPercent } from "@/lib/money"
import { customerContactFacts, type CustomerContact } from "./customer-contact"

/** Level of the issuer heading; section headings sit one level below it. */
export type PaperHeadingLevel = 1 | 2 | 3

/** Paper heading at an explicit level (h1–h4). */
export function PaperHeading({
  level,
  dir,
  children,
}: {
  level: number
  dir?: "auto"
  children: ReactNode
}) {
  if (level <= 1) return <h1 dir={dir}>{children}</h1>
  if (level === 2) return <h2 dir={dir}>{children}</h2>
  if (level === 3) return <h3 dir={dir}>{children}</h3>
  return <h4 dir={dir}>{children}</h4>
}

/**
 * Issuer heading and document title. With `logoSrc` the logo sits above the
 * issuer name inside an issuer block; without it the markup is unchanged.
 */
export function PaperHeader({
  issuerName,
  title,
  documentNumber,
  headingLevel = 1,
  logoSrc,
}: {
  issuerName: string
  title: string
  documentNumber: ReactNode
  headingLevel?: PaperHeadingLevel
  logoSrc?: string
}) {
  const issuer = (
    <PaperHeading level={headingLevel} dir="auto">
      {issuerName}
    </PaperHeading>
  )
  return (
    <header className="invoice-paper-header">
      {logoSrc ? (
        <div className="invoice-paper-issuer">
          {/* Decorative: the issuer name follows as text. */}
          <img className="invoice-paper-logo" src={logoSrc} alt="" />
          {issuer}
        </div>
      ) : (
        issuer
      )}
      <div>
        <PaperHeading level={headingLevel + 1}>{title}</PaperHeading>
        <p dir="auto">{documentNumber}</p>
      </div>
    </header>
  )
}

/** Customer fact followed by any further meta blocks (dates, reference). */
export function PaperMeta({
  customerLabel,
  customerName,
  children,
}: {
  customerLabel: string
  customerName: string
  children?: ReactNode
}) {
  return (
    <div className="invoice-paper-meta">
      <div>
        <span>{customerLabel}</span>
        <strong dir="auto">{customerName}</strong>
      </div>
      {children}
    </div>
  )
}

/**
 * A party's printed contact lines (legal name, contact, address, phone,
 * email), as frozen on a posted document or expected on a draft.
 */
export function PaperContactLines({
  contact,
}: {
  contact: CustomerContact | null
}) {
  // The same trimmed facts and reading direction as the side panel's.
  const facts = customerContactFacts(contact)
  if (!contact) return null
  return (
    <div>
      {facts.map((fact) => (
        <p
          key={fact.key}
          dir={fact.ltr ? "ltr" : "auto"}
          className={fact.key === "address" ? "whitespace-pre-line" : undefined}
        >
          {fact.key === "legal_name" || fact.key === "contact"
            ? `${fact.label}: ${fact.value}`
            : fact.value}
        </p>
      ))}
    </div>
  )
}

/** Effective transaction date and actual recorded time of a posted document. */
export function PaperDateFacts({
  transactionDate,
  transactionDateNote,
  recordedAt,
}: {
  transactionDate: string
  transactionDateNote: string
  recordedAt: string
}) {
  return (
    <div>
      <span>Date</span>
      <strong>
        <bdi>{transactionDate}</bdi>
      </strong>
      <span>{transactionDateNote}</span>
      <span>Saved at</span>
      <strong>
        <bdi>{recordedAt}</bdi>
      </strong>
    </div>
  )
}

/** One labelled meta block, for example a draft's number or reference. */
export function PaperMetaFact({
  label,
  value,
  note,
}: {
  label: string
  value: ReactNode
  note?: string
}) {
  return (
    <div>
      <span>{label}</span>
      <strong dir="auto">{value}</strong>
      {note ? <span>{note}</span> : null}
    </div>
  )
}

export type PaperItemRow = {
  key: string | number
  title: string
  /** Secondary identity lines such as variant, SKU and device identifiers. */
  identity: readonly string[]
  /** Quantity with unit, e.g. "3 pc". */
  quantityLabel: string
  unitPrice: string
  /** Line amount, or null when it cannot be computed yet. */
  amount: string | null
  /** Staff-only note hidden on paper, e.g. the price source. */
  screenNote?: string
  /**
   * Customer-visible line discount under the price, e.g. "Line discount
   * −QAR 10.00 (10%)"; `amount` is then the discounted net.
   */
  discountNote?: string
}

export function PaperItemsTable({
  caption,
  reference,
  rows,
  emptyText,
}: {
  caption: string
  /** Repeated on every printed page, e.g. "Invoice SI-1". */
  reference: ReactNode
  rows: readonly PaperItemRow[]
  emptyText: string
}) {
  return (
    <table>
      <caption className="sr-only">{caption}</caption>
      <thead>
        <tr className="invoice-repeat-reference">
          <th colSpan={2}>{reference}</th>
        </tr>
        <tr>
          <th scope="col">Item / quantity</th>
          <th scope="col">Amount</th>
        </tr>
      </thead>
      <tbody>
        {rows.length === 0 ? (
          <tr>
            <td colSpan={2}>{emptyText}</td>
          </tr>
        ) : (
          rows.map((row) => (
            <tr key={row.key}>
              <td>
                <strong dir="auto">{row.title}</strong>
                {row.identity.map((part, index) => (
                  <span
                    className="invoice-item-identity"
                    dir="auto"
                    key={`${index}-${part}`}
                  >
                    {part}
                  </span>
                ))}
                <span className="invoice-item-price" dir="ltr">
                  {row.quantityLabel} × <MoneyText value={row.unitPrice} />
                </span>
                {row.discountNote ? (
                  <span className="invoice-item-identity" dir="auto">
                    {row.discountNote}
                  </span>
                ) : null}
                {row.screenNote ? (
                  <span className="invoice-item-identity no-print">
                    {row.screenNote}
                  </span>
                ) : null}
              </td>
              <td>{row.amount ? <MoneyText value={row.amount} /> : "—"}</td>
            </tr>
          ))
        )}
      </tbody>
    </table>
  )
}

/** Subtotal and discount appear only when a discount applies. */
export function PaperTotals({
  subtotal,
  discount,
  total,
  serviceCharge,
  serviceChargePercent,
  tip,
}: {
  subtotal: string
  discount: string
  total: string
  /** Tips and service charge (0122), only when the sale has them. */
  serviceCharge?: string
  serviceChargePercent?: string
  tip?: string
}) {
  const discounted = !moneyEqual(discount, "0.00")
  return (
    <dl className="invoice-item-totals">
      {discounted || serviceCharge || tip ? (
        <div>
          <dt>Subtotal</dt>
          <dd>
            <MoneyText value={subtotal} />
          </dd>
        </div>
      ) : null}
      {discounted ? (
        <div>
          <dt>Discount</dt>
          <dd>
            <MoneyText value={discount} />
          </dd>
        </div>
      ) : null}
      {serviceCharge ? (
        <div>
          <dt>
            {serviceChargePercent
              ? `Service charge ${plainPercent(serviceChargePercent)}%`
              : "Service charge"}
          </dt>
          <dd>
            <MoneyText value={serviceCharge} />
          </dd>
        </div>
      ) : null}
      {tip ? (
        <div>
          <dt>Tip</dt>
          <dd>
            <MoneyText value={tip} />
          </dd>
        </div>
      ) : null}
      <div className="invoice-item-total">
        <dt>Total</dt>
        <dd>
          <MoneyText value={total} />
        </dd>
      </div>
    </dl>
  )
}

/**
 * Payment details and return policy sections, shown where the PDF shows
 * them (after items and payment). Renders nothing when neither is set.
 */
export function PaperPresentationSections({
  paymentDetails,
  returnPolicy,
  headingLevel,
}: {
  paymentDetails?: string
  returnPolicy?: string
  /** Level of these section headings. */
  headingLevel: number
}) {
  const sections = [
    { title: "Payment details", text: paymentDetails },
    { title: "Return policy", text: returnPolicy },
  ].filter((section): section is { title: string; text: string } =>
    Boolean(section.text)
  )
  if (!sections.length) return null
  return (
    <>
      {sections.map((section) => (
        <section
          key={section.title}
          className="invoice-paper-presentation"
          aria-label={section.title}
        >
          <PaperHeading level={headingLevel}>{section.title}</PaperHeading>
          <p dir="auto">{section.text}</p>
        </section>
      ))}
    </>
  )
}
