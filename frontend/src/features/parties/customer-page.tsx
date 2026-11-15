import {
  CustomerActionChips,
  CustomerProperties,
  CustomerSections,
} from "./customer-side-sheet"
import { PartyPage } from "./party-record"

/**
 * A customer's full page (`/customers/<id>`), the Full page layout of the
 * customer peek (`PartyPage`): the peek's page on the left, the sections
 * (Notes, Documents, Balance, Account) as tabs on the right.
 */
export function CustomerPage({ partyId }: { partyId: string }) {
  return (
    <PartyPage
      kind="customer"
      partyId={partyId}
      chips={(party) => <CustomerActionChips party={party} rows />}
      properties={(party) => <CustomerProperties party={party} />}
      sections={(party) => (
        <CustomerSections key={party.id} party={party} layout="page" />
      )}
    />
  )
}
