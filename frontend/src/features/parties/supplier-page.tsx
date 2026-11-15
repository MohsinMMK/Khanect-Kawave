import { PartyPage } from "./party-record"
import {
  SupplierActionChips,
  SupplierProperties,
  SupplierSections,
} from "./supplier-side-sheet"

/**
 * A supplier's full page (`/suppliers/<id>`), the Full page layout of the
 * supplier peek (`PartyPage`): the peek's page on the left, the sections
 * (Notes, Activity, Account) as tabs on the right.
 */
export function SupplierPage({ partyId }: { partyId: string }) {
  return (
    <PartyPage
      kind="supplier"
      partyId={partyId}
      chips={(party) => <SupplierActionChips party={party} rows />}
      properties={(party) => <SupplierProperties party={party} />}
      sections={(party) => (
        <SupplierSections key={party.id} party={party} layout="page" />
      )}
    />
  )
}
