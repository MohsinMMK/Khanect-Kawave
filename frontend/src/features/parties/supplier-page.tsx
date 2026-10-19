import { useAuth } from "@/lib/auth"
import { can } from "@/lib/permissions"
import { isBooksRole } from "@/lib/roles"

import { PartyPage } from "./party-record"
import {
  SupplierActionChips,
  SupplierDetails,
  SupplierSections,
} from "./supplier-side-sheet"

/**
 * A supplier's full page (`/suppliers/<id>`), the Full page layout of the
 * supplier sheet (`PartyPage`): the sections (Notes, Activity, Account) as
 * tabs on the right of the details.
 */
export function SupplierPage({ partyId }: { partyId: string }) {
  const { user } = useAuth()
  return (
    <PartyPage
      kind="supplier"
      partyId={partyId}
      chips={(party) => <SupplierActionChips party={party} rows />}
      details={(party) => (
        <SupplierDetails
          party={party}
          books={user ? isBooksRole(user.role) : false}
          canEdit={can(user, "party_write")}
        />
      )}
      sections={(party) => (
        <SupplierSections key={party.id} party={party} layout="page" />
      )}
    />
  )
}
