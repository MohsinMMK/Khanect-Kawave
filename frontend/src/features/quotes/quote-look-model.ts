import type { PaperPresentation } from "@/features/sales-documents/document-branding"
import { frozenDocumentTitle } from "@/features/sales-documents/document-look"
import {
  quoteHeadline,
  type LookPaperModel,
  type LookPaperParty,
} from "@/features/sales-documents/look-paper-model"
import type { PaperItemRow } from "@/features/sales-documents/paper-parts"
import type { QuoteParty, QuoteRevision } from "@/lib/quote-approval"
import { formatShopDay } from "@/lib/shop-time"

export type QuotePaperSource = Pick<
  QuoteRevision,
  "snapshot" | "revision_number" | "expires_at"
> & {
  issued_at?: string | null
  render_document?: unknown
  title?: unknown
  signer_name?: unknown
}

function partyOf(
  label: string,
  party: QuoteParty | null,
  empty: string
): LookPaperParty {
  if (!party) return { label, name: empty, lines: [] }
  return {
    label,
    name: party.display_name,
    lines: [
      party.legal_name
        ? { key: "legal", text: `Legal name: ${party.legal_name}` }
        : null,
      party.contact_name
        ? { key: "contact", text: `Contact: ${party.contact_name}` }
        : null,
      party.address ? { key: "address", text: party.address } : null,
      party.phone ? { key: "phone", text: party.phone, ltr: true } : null,
      party.email ? { key: "email", text: party.email, ltr: true } : null,
    ].filter(Boolean) as LookPaperParty["lines"],
  }
}

/**
 * Who signs for the shop: the name frozen with the version, when the
 * server sends one (`signer_name` beside or inside the snapshot).
 */
function signerName(quote: QuotePaperSource): string | null {
  const read = (value: unknown) =>
    typeof value === "string" && value.trim() ? value.trim() : null
  const render = quote.render_document as { signer_name?: unknown } | undefined
  return read(quote.signer_name) ?? read(render?.signer_name)
}

/** The v2 paper's facts for one frozen quote version. */
export function quoteLookModel(
  quote: QuotePaperSource,
  presentation: PaperPresentation | null
): LookPaperModel {
  const { snapshot } = quote
  const number = `${snapshot.quote_number} · v${quote.revision_number}`
  const validUntil = formatShopDay(quote.expires_at, null)
  const rows: PaperItemRow[] = snapshot.lines.map((line) => ({
    key: line.line_no,
    title: line.description,
    identity: line.sku ? [line.sku] : [],
    quantityLabel: `${line.quantity}${line.unit_symbol ? ` ${line.unit_symbol}` : ""}`,
    unitPrice: line.unit_price,
    amount: line.net,
  }))
  const shop = snapshot.business.display_name
  return {
    heading: "Quote",
    subtitle: frozenDocumentTitle(quote),
    label: `Quote ${snapshot.quote_number} version ${quote.revision_number}`,
    shopName: shop,
    logoSrc: presentation?.logoSrc,
    meta: [
      { key: "number", label: "Quote no.", value: number },
      ...(quote.issued_at
        ? [
            {
              key: "issued",
              label: "Issued",
              value: formatShopDay(quote.issued_at),
            },
          ]
        : []),
      ...(validUntil
        ? [{ key: "valid", label: "Valid until", value: validUntil }]
        : []),
      ...(snapshot.payment_terms_days !== null
        ? [
            {
              key: "terms-days",
              label: "Payment terms",
              value: `${snapshot.payment_terms_days} days`,
            },
          ]
        : []),
      ...(snapshot.customer_reference
        ? [
            {
              key: "reference",
              label: "Your order no.",
              value: snapshot.customer_reference,
            },
          ]
        : []),
    ],
    from: partyOf("From", snapshot.business, shop),
    billTo: partyOf("Prepared for", snapshot.customer, "Walk-in customer"),
    headline: quoteHeadline(snapshot.net, validUntil),
    reference: `Quote ${snapshot.quote_number}`,
    rows,
    emptyText: "No item lines recorded.",
    totals: [
      { key: "subtotal", label: "Subtotal", value: snapshot.gross },
      {
        key: "discount",
        label: "Discount",
        value: snapshot.discount,
        discount: true,
      },
      { key: "total", label: "Total", value: snapshot.net, strong: true },
    ],
    terms: snapshot.terms,
    paymentDetails: presentation?.paymentDetails,
    returnPolicy: presentation?.returnPolicy,
    notes: [
      `${snapshot.tax_label}. This offer does not reserve stock. Prices and availability are confirmed when the sale is invoiced.`,
    ],
    footerText: presentation?.footerText,
    signature: { shopName: shop, signerName: signerName(quote) },
  }
}
