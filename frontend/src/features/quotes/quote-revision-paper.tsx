import {
  PaperHeader,
  PaperHeading,
  PaperItemsTable,
  PaperMeta,
  PaperMetaFact,
  PaperPresentationSections,
  PaperTotals,
  type PaperItemRow,
} from "@/features/sales-documents/paper-parts"
import { frozenPaperPresentation } from "@/features/sales-documents/document-branding"
import { frozenDocumentAppearance } from "@/features/sales-documents/document-look"
import { formatShop } from "@/lib/shop-time"
import type { QuoteRevision } from "@/lib/quote-approval"
import { QuoteLookPaper } from "./quote-look-paper"

/**
 * Customer paper of one frozen quotation revision: business, customer,
 * lines, totals, agreed terms and the frozen logo, payment details, return
 * policy and footer exactly as recorded at issue (never current settings).
 * Heading level 2 keeps the record page's own level-one title.
 */
export function QuoteRevisionPaper({
  quote,
  logoSrc,
}: {
  quote: QuoteRevision | Omit<QuoteRevision, "issued_at" | "decline">
  /** The customer page's own logo URL (or null while none is available). */
  logoSrc?: string | null
}) {
  const { snapshot } = quote
  const presentation = frozenPaperPresentation(
    snapshot.issuer_presentation ?? quote.render_document?.issuer_presentation,
    logoSrc
  )
  // A look frozen with the version (template v2) draws the new paper.
  const appearance = frozenDocumentAppearance(quote)
  if (appearance)
    return (
      <QuoteLookPaper
        quote={quote}
        appearance={appearance}
        presentation={presentation}
      />
    )
  const rows: PaperItemRow[] = snapshot.lines.map((line) => ({
    key: line.line_no,
    title: line.description,
    identity: line.sku ? [line.sku] : [],
    quantityLabel: `${line.quantity}${line.unit_symbol ? ` ${line.unit_symbol}` : ""}`,
    unitPrice: line.unit_price,
    amount: line.net,
  }))
  const hasDetails = Boolean(
    snapshot.customer_reference ||
    snapshot.terms ||
    snapshot.payment_terms_days !== null
  )
  return (
    <article
      className="customer-invoice"
      aria-label={`Quote ${snapshot.quote_number} version ${quote.revision_number}`}
    >
      <PaperHeader
        issuerName={snapshot.business.display_name}
        title="Quote"
        documentNumber={snapshot.quote_number}
        headingLevel={2}
        logoSrc={presentation?.logoSrc}
      />
      <PaperMeta
        customerLabel="Customer"
        customerName={snapshot.customer?.display_name ?? "Walk-in customer"}
      >
        <PaperMetaFact
          label="Valid until"
          value={formatShop(quote.expires_at)}
          note={`Version ${quote.revision_number} · ${snapshot.tax_label}`}
        />
      </PaperMeta>
      {hasDetails ? (
        <section
          className="invoice-paper-meta invoice-paper-details"
          aria-label="Offer details"
        >
          {snapshot.customer_reference ? (
            <div>
              <strong>Customer order number</strong>
              <p dir="auto">{snapshot.customer_reference}</p>
            </div>
          ) : null}
          {snapshot.payment_terms_days !== null ? (
            <div>
              <strong>Payment terms</strong>
              <p>{snapshot.payment_terms_days} days</p>
            </div>
          ) : null}
          {snapshot.terms ? (
            <div>
              <strong>Terms</strong>
              <p dir="auto" className="whitespace-pre-line">
                {snapshot.terms}
              </p>
            </div>
          ) : null}
        </section>
      ) : null}
      <section className="invoice-paper-items" aria-label="Items">
        <PaperHeading level={3}>Items</PaperHeading>
        <div className="invoice-items">
          <PaperItemsTable
            caption="Quote items"
            reference={`Quote ${snapshot.quote_number}`}
            rows={rows}
            emptyText="No item lines recorded."
          />
          <PaperTotals
            subtotal={snapshot.gross}
            discount={snapshot.discount}
            total={snapshot.net}
          />
        </div>
      </section>
      {presentation ? (
        <PaperPresentationSections
          paymentDetails={presentation.paymentDetails}
          returnPolicy={presentation.returnPolicy}
          headingLevel={3}
        />
      ) : null}
      <p className="invoice-paper-note">
        This offer does not reserve stock. Prices and availability are confirmed
        when the sale is invoiced.
      </p>
      {presentation?.footerText ? (
        <footer className="invoice-paper-footer">
          <p dir="auto" className="invoice-paper-footer-text">
            {presentation.footerText}
          </p>
        </footer>
      ) : null}
    </article>
  )
}
