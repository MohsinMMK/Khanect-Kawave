import { useState } from "react"
import { HugeiconsIcon } from "@hugeicons/react"
import { Add01Icon, UserIcon } from "@hugeicons/core-free-icons"

import { ChoiceList, ChoiceRow } from "@/components/choice-list"
import { IconTile } from "@/components/icon-tile"
import { SearchField } from "@/components/search-field"
import { Button } from "@/components/ui/button"
import {
  customerMatches,
  isSelectableCustomer,
  selectedCustomerLabel,
} from "@/features/parties/customer-search"
import { PartyAvatar } from "@/features/parties/party-avatar"
import { PartyCreateSheet } from "@/features/parties/party-create-sheet"
import type { Party, SellCustomer } from "@/lib/types"

import { CheckoutQuestion } from "./checkout-question"

/** Customers shown at once; typing finds the rest. */
const SHOWN = 6

/** Step 1: who the sale is for. One tap answers it and moves on. */
export function CheckoutCustomerStep({
  customerId,
  refreshing,
  onAccount,
  parties,
  canAddCustomer,
  onChoose,
}: {
  /** The chosen customer, or the one whose prices are loading; "" for none. */
  customerId: string
  refreshing: boolean
  /** The sale goes on account, so it needs a customer. */
  onAccount: boolean
  parties: readonly (Party | SellCustomer)[]
  canAddCustomer: boolean
  /** Chooses a customer; "" for a walk-in. */
  onChoose: (partyId: string) => void
}) {
  const [query, setQuery] = useState("")
  const [newCustomer, setNewCustomer] = useState({ open: false, key: 0 })
  const typed = query.trim()
  const matches = parties.filter(
    (party) => isSelectableCustomer(party) && customerMatches(party, typed)
  )
  // The chosen customer leads the list, so it is in sight.
  const ordered = typed
    ? matches
    : [...matches].sort(
        (a, b) => Number(b.id === customerId) - Number(a.id === customerId)
      )
  const shown = ordered.slice(0, SHOWN)
  const more = ordered.length - shown.length
  const gone =
    customerId !== "" &&
    !parties.some(
      (party) => party.id === customerId && isSelectableCustomer(party)
    )
  return (
    <>
      <CheckoutQuestion>Who is it for?</CheckoutQuestion>
      {onAccount ? (
        <p className="-mt-3 text-sm text-muted-foreground">
          An on-account sale needs a customer.
        </p>
      ) : null}
      <SearchField
        id="sell-customer"
        aria-label="Find a customer"
        placeholder="Find a customer"
        value={query}
        onValueChange={setQuery}
        onClear={() => setQuery("")}
        onKeyDown={(event) => {
          // Enter takes the only customer found, never a guess.
          if (event.key !== "Enter" || !typed || matches.length !== 1) return
          event.preventDefault()
          onChoose(matches[0].id)
        }}
      />
      {gone ? (
        <p className="text-sm text-muted-foreground">
          {selectedCustomerLabel(customerId, parties)}. Choose an active
          customer.
        </p>
      ) : null}
      <ChoiceList label="Customers">
        {!typed ? (
          <li>
            <ChoiceRow
              leading={
                <IconTile size="sm">
                  <HugeiconsIcon icon={UserIcon} size={18} aria-hidden="true" />
                </IconTile>
              }
              label="Walk-in customer"
              trailing="dot"
              selected={customerId === "" && !onAccount}
              onClick={() => onChoose("")}
            />
          </li>
        ) : null}
        {shown.map((party) => (
          <li key={party.id}>
            <ChoiceRow
              leading={
                <PartyAvatar
                  party={{
                    id: party.id,
                    display_name: party.display_name,
                    avatar_version:
                      "avatar_version" in party ? party.avatar_version : null,
                  }}
                />
              }
              label={party.display_name}
              hint={
                refreshing && party.id === customerId
                  ? "Updating prices…"
                  : party.has_overdue_receivables
                    ? "Has overdue unpaid invoices"
                    : undefined
              }
              trailing="dot"
              selected={party.id === customerId}
              onClick={() => onChoose(party.id)}
            />
          </li>
        ))}
      </ChoiceList>
      {typed && matches.length === 0 ? (
        <p role="status" className="text-sm text-muted-foreground">
          No matching customers
        </p>
      ) : more > 0 ? (
        <p className="text-sm text-muted-foreground">
          {more} more. Type a name or phone number to find them.
        </p>
      ) : null}
      {canAddCustomer ? (
        <Button
          type="button"
          variant="ghost"
          className="self-start"
          onClick={() =>
            setNewCustomer((current) => ({
              open: true,
              key: current.key + 1,
            }))
          }
        >
          <HugeiconsIcon icon={Add01Icon} aria-hidden="true" />
          New customer
        </Button>
      ) : null}
      <PartyCreateSheet
        key={newCustomer.key}
        open={newCustomer.open}
        onOpenChange={(open) =>
          setNewCustomer((current) => ({ ...current, open }))
        }
        origin="sale"
        kind="customer"
        existingParties={[...parties]}
        initialName={typed}
        onSelected={(partyId) => onChoose(partyId)}
      />
    </>
  )
}
