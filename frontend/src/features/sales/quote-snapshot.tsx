import { MoneyText } from "@/components/money-text"
import { Badge } from "@/components/ui/badge"
import { SectionTitle } from "@/components/workspace-heading"
import { formatShop } from "@/lib/qatar"
import type { QuoteRevision } from "@/lib/quote-approval"

const QUOTE_STATE_LABELS: Record<QuoteRevision["state"], string> = {
  pending: "Waiting for reply",
  accepted: "Accepted",
  superseded: "Replaced by a newer version",
  cancelled: "Cancelled",
  declined: "Declined",
}

export function QuoteSnapshotView({
  quote,
}: {
  quote: QuoteRevision | Omit<QuoteRevision, "issued_at">
}) {
  const snapshot = quote.snapshot
  // Frozen with this revision (0079); never the business's current settings.
  const presentation =
    snapshot.issuer_presentation ?? quote.render_document?.issuer_presentation
  const parties: { label: string; party: typeof snapshot.customer }[] = [
    { label: "From", party: snapshot.business },
    { label: "Customer", party: snapshot.customer },
  ]
  return (
    <div className="flex min-w-0 flex-col gap-4">
      <div className="flex flex-wrap items-center gap-2">
        <SectionTitle>Quote {snapshot.quote_number}</SectionTitle>
        <Badge variant="outline">
          Version {quote.revision_number} · {QUOTE_STATE_LABELS[quote.state]}
        </Badge>
      </div>
      <p className="text-sm text-muted-foreground">
        Prices fixed when sent · valid until {formatShop(quote.expires_at)} ·{" "}
        {snapshot.tax_label}
      </p>
      <div className="grid min-w-0 gap-4 sm:grid-cols-2">
        {parties.map(({ label, party }) => {
          return (
            <section key={label} className="min-w-0 text-sm">
              <h3 className="font-medium">{label}</h3>
              {party ? (
                <>
                  <p className="break-words" dir="auto">
                    {party.display_name}
                  </p>
                  {party.legal_name ? (
                    <p className="break-words" dir="auto">
                      Legal name: {party.legal_name}
                    </p>
                  ) : null}
                  {party.contact_name ? (
                    <p className="break-words" dir="auto">
                      Contact: {party.contact_name}
                    </p>
                  ) : null}
                  {[party.address, party.phone, party.email]
                    .filter(Boolean)
                    .map((value, index) => (
                      <p
                        key={index}
                        className="break-words whitespace-pre-line"
                        dir="auto"
                      >
                        {value}
                      </p>
                    ))}
                </>
              ) : (
                <p>Walk-in customer · no customer identity recorded</p>
              )}
            </section>
          )
        })}
      </div>
      <div className="min-w-0 overflow-x-auto">
        <table className="w-full text-sm">
          <caption className="sr-only">Quote items and totals</caption>
          <thead>
            <tr>
              <th scope="col" className="py-2 text-start">
                Item
              </th>
              <th scope="col" className="px-2 py-2 text-end">
                Quantity
              </th>
              <th scope="col" className="py-2 text-end">
                Net
              </th>
            </tr>
          </thead>
          <tbody>
            {snapshot.lines.map((line) => (
              <tr key={line.line_no}>
                <th
                  scope="row"
                  className="py-2 text-start font-normal break-words"
                >
                  {line.description}
                  {line.sku ? (
                    <span className="block text-muted-foreground">
                      {line.sku}
                    </span>
                  ) : null}
                </th>
                <td className="px-2 py-2 text-end whitespace-nowrap">
                  {line.quantity} {line.unit_symbol}
                </td>
                <td className="py-2 text-end whitespace-nowrap">
                  <MoneyText value={line.net} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <dl className="flex flex-col gap-2 text-sm">
        {[
          ["Subtotal", snapshot.gross],
          ["Discount", snapshot.discount],
          ["Total", snapshot.net],
        ].map(([label, value]) => (
          <div key={label} className="flex items-center justify-between gap-3">
            <dt>{label}</dt>
            <dd>
              <MoneyText value={value} />
            </dd>
          </div>
        ))}
        <div>
          <dt className="font-medium">Payment terms</dt>
          <dd>
            {snapshot.payment_terms_days === null
              ? "Not recorded"
              : `${snapshot.payment_terms_days} days`}
          </dd>
        </div>
        {snapshot.customer_reference ? (
          <div>
            <dt className="font-medium">Customer order number</dt>
            <dd className="break-words">{snapshot.customer_reference}</dd>
          </div>
        ) : null}
        {snapshot.terms ? (
          <div>
            <dt className="font-medium">Terms</dt>
            <dd className="break-words whitespace-pre-line">
              {snapshot.terms}
            </dd>
          </div>
        ) : null}
      </dl>
      {presentation?.payment_details || presentation?.return_policy ? (
        <dl className="flex flex-col gap-2 text-sm">
          {presentation.payment_details ? (
            <div>
              <dt className="font-medium">Payment details</dt>
              <dd className="break-words whitespace-pre-line" dir="auto">
                {presentation.payment_details}
              </dd>
            </div>
          ) : null}
          {presentation.return_policy ? (
            <div>
              <dt className="font-medium">Return policy</dt>
              <dd className="break-words whitespace-pre-line" dir="auto">
                {presentation.return_policy}
              </dd>
            </div>
          ) : null}
        </dl>
      ) : null}
      <p className="text-sm text-muted-foreground">
        Accepting this quote does not reserve stock, make a sale or take
        payment. Delivery and payment follow separately.
      </p>
      {presentation?.footer_text ? (
        <p
          className="text-sm break-words whitespace-pre-line text-muted-foreground"
          dir="auto"
        >
          {presentation.footer_text}
        </p>
      ) : null}
    </div>
  )
}
