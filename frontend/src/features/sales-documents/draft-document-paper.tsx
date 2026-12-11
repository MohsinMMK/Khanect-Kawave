import type { ReactNode } from "react"
import { displayQuantity } from "@/lib/money"

import { formatDueDate } from "@/features/invoices/invoice-terms"
import { customerContactFacts, type CustomerContact } from "./customer-contact"
import type { PaperPresentation } from "./document-branding"
import type { DocumentAppearance } from "./document-look"
import { draftLookModel, type DraftLookSource } from "./draft-look-model"
import { LookPaper } from "./look-paper"
import {
  PaperContactLines,
  PaperHeader,
  PaperHeading,
  PaperItemsTable,
  PaperMeta,
  PaperMetaFact,
  PaperPresentationSections,
  PaperTotals,
  type PaperItemRow,
} from "./paper-parts"

type DraftDocumentKind = "invoice" | "quotation"

type DraftDocumentTotals = {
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
    numberNote: "Number given when the invoice is saved",
  },
  quotation: {
    title: "Quote",
    numberLabel: "Quote number",
    numberNote: "Number given when the draft is first saved",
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
  expectedDueOn = null,
  title,
  record,
  draftNumber,
  footnote,
  presentation,
}: {
  kind: DraftDocumentKind
  issuerName: string
  /**
   * Selected customer, or null for a walk-in sale. `contact` holds the
   * profile facts that print under Customer contact, as posting freezes them.
   */
  customer: { name: string; contact?: CustomerContact | null } | null
  lines: readonly PaperItemRow[]
  /** Null while any line amount is incomplete. */
  totals: DraftDocumentTotals | null
  /** Customer PO or reference, shown to the customer. */
  reference?: string
  /** Customer-visible notes. */
  notes?: string
  /** Payment terms the document is expected to carry, in days. */
  expectedTermsDays?: number | null
  /**
   * Expected due date (YYYY-MM-DD) for the planned document date, printed
   * as on the posted invoice; the server freezes the real one.
   */
  expectedDueOn?: string | null
  /** Overrides the paper title, e.g. "Sales order". */
  title?: string
  /**
   * A saved record without a frozen revision: its number and a state label
   * (for example "Not a frozen revision") replace the draft wording.
   */
  record?: { number: string; state: string }
  /**
   * The number a saved draft already has (quotes are numbered when first
   * saved and keep it when sent); the paper stays marked as a draft.
   */
  draftNumber?: string
  /** Overrides the closing note under the lines. */
  footnote?: string
  /**
   * Current Invoices & quotes branding (logo, payment details, return
   * policy, footer), previewed here and frozen only at post/issue.
   */
  presentation?: PaperPresentation | null
}) {
  const text = {
    ...KIND_TEXT[kind],
    ...(title ? { title, numberLabel: `${title} number` } : {}),
  }
  const trimmedReference = reference?.trim()
  const trimmedNotes = notes?.trim()
  const hasDays = expectedTermsDays !== null && expectedTermsDays !== undefined
  const dueText = formatDueDate(expectedDueOn)
  const hasTerms = hasDays || Boolean(dueText)
  const hasContact = customerContactFacts(customer?.contact).length > 0
  const frozenAt = kind === "invoice" ? "invoice is saved" : "quote is sent"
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
        documentNumber={record ? record.number : "Draft — not final"}
        headingLevel={2}
        logoSrc={presentation?.logoSrc}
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
        ) : draftNumber ? (
          <PaperMetaFact
            label={text.numberLabel}
            value={draftNumber}
            note="Kept when the quote is sent"
          />
        ) : (
          <PaperMetaFact label={text.numberLabel} value={text.numberNote} />
        )}
      </PaperMeta>
      {hasContact || trimmedReference || hasTerms ? (
        <section
          className="invoice-paper-meta invoice-paper-details"
          aria-label="Draft details"
        >
          {hasContact ? (
            <div>
              <strong>Customer contact</strong>
              <PaperContactLines contact={customer?.contact ?? null} />
            </div>
          ) : null}
          {trimmedReference ? (
            <div>
              <strong>Customer order number</strong>
              <p dir="auto">{trimmedReference}</p>
            </div>
          ) : null}
          {hasTerms ? (
            <div>
              <strong>Payment terms</strong>
              {hasDays ? <p>{expectedTermsDays} days</p> : null}
              {dueText ? <p>Due {dueText}</p> : null}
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
            rows={lines.map((line) => ({
              ...line,
              quantityLabel: line.quantityLabel.replace(
                /^\d+(?:\.\d+)?(?=\s|$)/,
                displayQuantity
              ),
            }))}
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
      {presentation ? (
        <PaperPresentationSections
          paymentDetails={presentation.paymentDetails}
          returnPolicy={presentation.returnPolicy}
          headingLevel={3}
        />
      ) : null}
      <p className="invoice-paper-note">
        {footnote ??
          `Draft preview. Prices, availability and totals are checked again when the ${frozenAt}.`}
      </p>
      {presentation ? (
        <p className="invoice-paper-note">
          {`Logo, payment details and footer preview the current Invoices & quotes settings; they are locked in when the ${frozenAt}.`}
        </p>
      ) : null}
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

/**
 * A quote draft on the new paper (template v2) with its own look. In the
 * editor (`editing`) the title, customer, lines and terms are fields on the
 * paper and the signature waits for Preview.
 */
export function DraftLookPaper({
  source,
  appearance,
  editing = false,
  titleField,
  billToField,
  items,
  termsField,
}: {
  source: DraftLookSource
  appearance: DocumentAppearance
  editing?: boolean
  titleField?: ReactNode
  billToField?: ReactNode
  items?: ReactNode
  termsField?: ReactNode
}) {
  const model = draftLookModel(source)
  return (
    <LookPaper
      model={
        editing
          ? {
              ...model,
              label: `Draft ${model.heading.toLowerCase()}, edited on the paper`,
              signature: null,
              notes: [],
            }
          : model
      }
      appearance={appearance}
      editing={editing}
      titleField={titleField}
      billToField={billToField}
      items={items}
      termsField={termsField}
    />
  )
}
