/**
 * The paper of a document that carries its own look (`appearance`, template
 * v2): big title and subtitle, meta list, From and Bill to, one big amount
 * line, a heavy rule, the items, totals, terms and payment details; a quote
 * adds the signature block. The PDF renderer draws the same sections with
 * the same class names (docs/specs/documents.md, "Template v2"). Callers
 * resolve every label and amount; this file only lays them out.
 */
import type { ReactNode } from "react"
import { formatMoney } from "@/lib/money"
import type { DocumentAppearance } from "./document-look"
import {
  accentName,
  monogram,
  plainAmount,
  visibleTotals,
  type LookPaperModel,
  type LookPaperParty,
} from "./look-paper-model"
import "./look-paper.css"

function Party({ party }: { party: LookPaperParty }) {
  return (
    <section className="doc-paper-party" aria-label={party.label}>
      <p className="doc-paper-label">{party.label}</p>
      <p className="doc-paper-party-name" dir="auto">
        {party.name}
      </p>
      {party.lines.map((line) => (
        <p
          key={line.key}
          className="doc-paper-party-line"
          dir={line.ltr ? "ltr" : "auto"}
        >
          {line.text}
        </p>
      ))}
    </section>
  )
}

export function LookPaper({
  model,
  appearance,
  headingLevel = 2,
  items,
  editing = false,
  titleField,
  billToField,
  termsField,
}: {
  model: LookPaperModel
  appearance: DocumentAppearance
  /** Level of the big title; section labels are not headings. */
  headingLevel?: 1 | 2 | 3
  /** Replaces the printed items table, for editing lines on the paper. */
  items?: ReactNode
  /**
   * A draft edited on the paper: the sheet follows the app's theme so its
   * fields read in dark mode, and the field slots below replace the text.
   */
  editing?: boolean
  /** Replaces the subtitle with the title field. */
  titleField?: ReactNode
  /** Replaces the Bill to block with the customer field. */
  billToField?: ReactNode
  /** Replaces the terms text while the Terms switch is on. */
  termsField?: ReactNode
}) {
  const Title = `h${headingLevel}` as "h1" | "h2" | "h3"
  const totals = visibleTotals(model.totals, appearance.show_discount)
  const sections = [
    ...(model.references ?? []),
    appearance.show_terms && (model.terms || termsField)
      ? { key: "terms", label: "Terms", text: model.terms ?? "" }
      : null,
    ...(model.extraSections ?? []),
    model.paymentDetails
      ? {
          key: "payment",
          label: "Payment details",
          text: model.paymentDetails,
        }
      : null,
    model.returnPolicy
      ? { key: "return", label: "Return policy", text: model.returnPolicy }
      : null,
  ].filter(Boolean) as { key: string; label: string; text: string }[]
  return (
    <article
      className="doc-paper"
      aria-label={model.label}
      data-template="2"
      data-layout={appearance.layout}
      data-spacing={appearance.spacing}
      data-doc-accent={accentName(appearance.accent)}
      data-editing={editing ? "" : undefined}
    >
      <header className="doc-paper-head">
        <div className="doc-paper-title">
          <Title>{model.heading}</Title>
          {titleField ? (
            <div className="doc-paper-subtitle">{titleField}</div>
          ) : model.subtitle ? (
            <p className="doc-paper-subtitle" dir="auto">
              {model.subtitle}
            </p>
          ) : null}
        </div>
        <div className="doc-paper-brand">
          <span className="doc-paper-shop" dir="auto">
            {model.shopName}
          </span>
          {appearance.show_logo ? (
            model.logoSrc ? (
              // Decorative: the shop name is printed beside it.
              <img className="doc-paper-logo" src={model.logoSrc} alt="" />
            ) : (
              <span className="doc-paper-mark" aria-hidden="true">
                {monogram(model.shopName)}
              </span>
            )
          ) : null}
        </div>
      </header>
      <dl className="doc-paper-meta">
        {model.meta.map((row) => (
          <div key={row.key}>
            <dt>{row.label}</dt>
            <dd dir="auto">{row.value}</dd>
          </div>
        ))}
      </dl>
      <div className="doc-paper-parties">
        <Party party={model.from} />
        {billToField ? (
          <div className="doc-paper-party">{billToField}</div>
        ) : (
          <Party party={model.billTo} />
        )}
      </div>
      <p className="doc-paper-headline" dir="ltr">
        {model.headline}
      </p>
      {model.status ? (
        <p className="doc-paper-status" dir="auto">
          Status: {model.status}
        </p>
      ) : null}
      <div className="doc-paper-items">
        {items ?? (
          <table>
            <caption className="sr-only">{`${model.heading} items`}</caption>
            <thead>
              <tr className="doc-paper-repeat">
                <th colSpan={4}>{model.reference}</th>
              </tr>
              <tr>
                <th scope="col">Description</th>
                <th scope="col">Qty</th>
                <th scope="col">Price</th>
                <th scope="col">Amount</th>
              </tr>
            </thead>
            <tbody>
              {model.rows.length === 0 ? (
                <tr>
                  <td colSpan={4}>{model.emptyText}</td>
                </tr>
              ) : (
                model.rows.map((row) => (
                  <tr key={row.key}>
                    <td>
                      <span className="doc-paper-item" dir="auto">
                        {row.title}
                      </span>
                      {appearance.show_line_details && row.identity.length ? (
                        <span className="doc-paper-detail" dir="auto">
                          {row.identity.join(" · ")}
                        </span>
                      ) : null}
                      {row.discountNote ? (
                        <span className="doc-paper-detail" dir="auto">
                          {row.discountNote}
                        </span>
                      ) : null}
                      {row.screenNote ? (
                        <span className="doc-paper-detail no-print">
                          {row.screenNote}
                        </span>
                      ) : null}
                    </td>
                    <td dir="ltr">{row.quantityLabel}</td>
                    <td dir="ltr">{plainAmount(row.unitPrice)}</td>
                    <td dir="ltr">
                      {row.amount ? plainAmount(row.amount) : "—"}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        )}
      </div>
      <section aria-label="Document totals">
        <dl className="doc-paper-totals">
          {totals.map((row) => (
            <div
              key={row.key}
              className={row.strong ? "doc-paper-total" : undefined}
            >
              <dt>{row.label}</dt>
              <dd dir="ltr">
                {row.strong ? formatMoney(row.value) : plainAmount(row.value)}
              </dd>
            </div>
          ))}
        </dl>
      </section>
      {sections.map((section) => (
        <section
          key={section.key}
          className="doc-paper-section"
          aria-label={section.label}
        >
          <p className="doc-paper-label">{section.label}</p>
          {section.key === "terms" && termsField ? (
            termsField
          ) : (
            <p dir="auto" className="whitespace-pre-line">
              {section.text}
            </p>
          )}
        </section>
      ))}
      {model.notes?.map((note) => (
        <p key={note} className="doc-paper-note" dir="auto">
          {note}
        </p>
      ))}
      {model.signature ? (
        <div className="doc-paper-signature">
          <div>
            <p className="doc-paper-label">Accepted by</p>
            <span className="doc-paper-sign-line" aria-hidden="true" />
            <p className="doc-paper-label">Name and date</p>
          </div>
          <div className="doc-paper-signer">
            <p className="doc-paper-label" dir="auto">
              For {model.signature.shopName}
            </p>
            {model.signature.signerName ? (
              <p className="doc-paper-party-name" dir="auto">
                {model.signature.signerName}
              </p>
            ) : null}
          </div>
        </div>
      ) : null}
      {model.footerText ? (
        <footer className="doc-paper-footer">
          <p dir="auto">{model.footerText}</p>
        </footer>
      ) : null}
    </article>
  )
}
