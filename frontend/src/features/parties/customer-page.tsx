import { useAuth } from "@/lib/auth"
import { can } from "@/lib/permissions"

import {
  CustomerActionChips,
  CustomerDetails,
  CustomerSections,
} from "./customer-side-sheet"
import { PartyPage } from "./party-record"

/**
 * A customer's full page (`/customers/<id>`), the Full page layout of the
 * customer sheet (`PartyPage`): the sections (Notes, Documents, Balance,
 * Account) as tabs on the right of the details.
 */
export function CustomerPage({ partyId }: { partyId: string }) {
  const { user } = useAuth()
  return (
    <PartyPage
      kind="customer"
      partyId={partyId}
      chips={(party) => <CustomerActionChips party={party} rows />}
      details={(party) => (
        <CustomerDetails party={party} canEdit={can(user, "party_write")} />
      )}
      sections={(party) => (
        <CustomerSections key={party.id} party={party} layout="page" />
      )}
    />
  )
}
