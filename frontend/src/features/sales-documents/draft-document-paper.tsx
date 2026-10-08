import {
  PaperHeader,
  PaperHeading,
  PaperItemsTable,
  PaperMeta,
  PaperMetaFact,
  PaperTotals,
  type PaperItemRow,
} from "./paper-parts"

export type DraftDocumentKind = "invoice" | "quotation"

export type DraftDocumentTotals = {
  subtotal: string
  discount: string
  total: string
}

const KIND_TEXT: Record<
  DraftDocumentKind,
  { title: string; numberLabel: string; numberNote: string }
> = {
  invoice: {
    title: "Invoice",
    numberLabel: "Invoice number",
    numberNote: "Number assigned when posted",
  },
  quotation: {
    title: "Quotation",
    numberLabel: "Quotation number",
    numberNote: "Number assigned when issued",
  },
}

/**
 * Customer-paper preview of an unposted invoice or quotation. It is clearly
 * labelled as a draft, has no document number or QR code, and uses heading
 * level 2 so the editor page keeps its own level-one title. The server
 * recalculates and freezes every fact when the document is posted or issued.
 */
export function DraftDocumentPaper({
  kind,
  issuerName,
  customer,
  lines,
  totals,
  reference,
  notes,
  expectedTermsDays,
  title,
  record,
  footnote,
}: {
  kind: DraftDocumentKind
  issuerName: string
  /** Selected customer, or null for a walk-in sale. */
  customer: { name: string } | null
  lines: readonly PaperItemRow[]
  /** Null while any line amount is incomplete. */
  totals: DraftDocumentTotals | null
  /** Customer PO or reference, shown to the customer. */
  reference?: string
  /** Customer-visible notes. */
  notes?: string
  /** Payment terms the document is expected to carry, in days. */
  expectedTermsDays?: number | null
  /** Overrides the paper title, e.g. "Sales order". */
  title?: string
  /**
   * A saved record without a frozen revision: its number and a state label
   * (for example "Not a frozen revision") replace the draft wording.
   */
  record?: { number: string; state: string }
  /** Overrides the closing note under the lines. */
  footnote?: string
}) {
  const text = {
    ...KIND_TEXT[kind],
    ...(title ? { title, numberLabel: `${title} number` } : {}),
  }
  const trimmedReference = reference?.trim()
  const trimmedNotes = notes?.trim()
  const hasTerms = expectedTermsDays !== null && expectedTermsDays !== undefined
  return (
    <article
      className="customer-invoice"
      aria-label={
        record
          ? `${text.title} ${record.number} preview`
          : `Draft ${text.title.toLowerCase()} preview`
      }
      data-draft="true"
    >
      <PaperHeader
        issuerName={issuerName}
        title={text.title}
        documentNumber={record ? record.number : "Draft — not issued"}
        headingLevel={2}
      />
      <PaperMeta
        customerLabel="Customer"
        customerName={customer?.name ?? "Walk-in customer"}
      >
        {record ? (
          <PaperMetaFact
            label={text.numberLabel}
            value={record.number}
            note={record.state}
          />
        ) : (
          <PaperMetaFact label={text.numberLabel} value={text.numberNote} />
        )}
      </PaperMeta>
      {trimmedReference || hasTerms ? (
        <section
          className="invoice-paper-meta invoice-paper-details"
          aria-label="Draft details"
        >
          {trimmedReference ? (
            <div>
              <strong>Customer PO / reference</strong>
              <p dir="auto">{trimmedReference}</p>
            </div>
          ) : null}
          {hasTerms ? (
            <div>
              <strong>Payment terms</strong>
              <p>{expectedTermsDays} days</p>
            </div>
          ) : null}
        </section>
      ) : null}
      <section className="invoice-paper-items" aria-label="Items">
        <PaperHeading level={3}>Items</PaperHeading>
        <div className="invoice-items">
          <PaperItemsTable
            caption={`${text.title} items`}
            reference={
              record ? `${text.title} ${record.number}` : `${text.title} draft`
            }
            rows={lines}
            emptyText="Items you add appear here."
          />
          {totals ? (
            <PaperTotals
              subtotal={totals.subtotal}
              discount={totals.discount}
              total={totals.total}
            />
          ) : (
            <p className="invoice-paper-note">
              Totals appear when every line has a valid amount.
            </p>
          )}
        </div>
      </section>
      {trimmedNotes ? (
        <section aria-label="Notes">
          <PaperHeading level={3}>Notes</PaperHeading>
          <p dir="auto" className="whitespace-pre-line">
            {trimmedNotes}
          </p>
        </section>
      ) : null}
      <p className="invoice-paper-note">
        {footnote ??
          `Draft preview. Prices, availability and totals are checked again when the ${kind === "invoice" ? "invoice is posted" : "quotation is issued"}.`}
      </p>
    </article>
  )
}
