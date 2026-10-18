import { useId } from "react"
import { Link } from "@tanstack/react-router"

import { buttonVariants } from "@/components/ui/button"
import { RecordPanel } from "@/components/ui/record-panel"
import {
  customerContactFacts,
  partyContact,
  type CustomerContactFact,
} from "@/features/sales-documents/customer-contact"
import type { Party } from "@/lib/types"

/**
 * The chosen customer's printed details under the customer field: legal
 * name, contact, address, phone and email from the customer profile, which
 * the invoice freezes when it is saved. They change in the profile, so the
 * panel links there instead of editing them for one invoice.
 */
export function InvoiceCustomerDetails({
  party,
  canEdit,
}: {
  party: Party
  /** Staff who can change customers see Edit customer, others View customer. */
  canEdit: boolean
}) {
  const headingId = useId()
  const facts = customerContactFacts(partyContact(party))
  return (
    <RecordPanel
      render={<section aria-labelledby={headingId} />}
      variant="muted"
      padding="sm"
      spacing="tight"
      className="flex flex-col"
    >
      <div className="flex items-center justify-between gap-3">
        <h2 id={headingId} className="text-sm font-medium">
          Customer details
        </h2>
        <Link
          to="/parties/$partyId"
          params={{ partyId: party.id }}
          search={{ from: "customer" }}
          className={buttonVariants({ variant: "link", size: "text-link" })}
        >
          {canEdit ? "Edit customer" : "View customer"}
        </Link>
      </div>
      {facts.length ? (
        <CustomerContactList facts={facts} />
      ) : (
        <p className="text-sm text-muted-foreground">
          No address, phone or email saved for this customer.
        </p>
      )}
      <p className="text-xs text-muted-foreground">
        Printed on the invoice as saved in the customer’s details.
      </p>
    </RecordPanel>
  )
}

/** Label and value rows of a customer's contact facts. */
export function CustomerContactList({
  facts,
}: {
  facts: readonly CustomerContactFact[]
}) {
  return (
    <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 text-sm">
      {facts.map((fact) => (
        <div key={fact.key} className="contents">
          <dt className="text-muted-foreground">{fact.label}</dt>
          <dd
            className="min-w-0 break-words whitespace-pre-line"
            dir={fact.ltr ? "ltr" : "auto"}
          >
            {fact.ltr ? <bdi>{fact.value}</bdi> : fact.value}
          </dd>
        </div>
      ))}
    </dl>
  )
}
