import { useQuery } from "@tanstack/react-query"
import { useNavigate } from "@tanstack/react-router"

import {
  RecordPage,
  RecordPageDetails,
  RecordPageIdentity,
  StaleRecordAlert,
} from "@/components/record-page"
import { useRecordPageBack } from "@/components/record-page-model"
import { useSheetLayout } from "@/components/record-sheet-model"
import { QueryGate } from "@/components/query-state"
import { fetchParty } from "@/lib/api"
import { useAuth } from "@/lib/auth"
import { can } from "@/lib/permissions"
import { keys } from "@/lib/query-keys"
import { isBooksRole } from "@/lib/roles"
import { PartyProfileButton } from "./party-avatar"
import { PartySheetHeaderActions } from "./party-sheet-actions"
import { SUPPLIER_LAYOUT_STORAGE_KEY } from "./party-sheet-model"
import {
  SupplierActionChips,
  SupplierDetails,
  SupplierSections,
} from "./supplier-side-sheet"

/**
 * A supplier's full page (`/suppliers/<id>`), the Full page layout of the
 * supplier sheet, laid out like the customer's (`RecordPage`): the picture
 * and name, the one-tap actions and every detail in the left column; the
 * sections (Notes, Activity, Account) as tabs on the right. Back returns to
 * where the page was opened from, or to the register when the page was
 * opened directly. Choosing Drawer goes back to the register with the sheet
 * open.
 */
export function SupplierPage({ partyId }: { partyId: string }) {
  const navigate = useNavigate()
  const { user } = useAuth()
  const sheetLayout = useSheetLayout(SUPPLIER_LAYOUT_STORAGE_KEY, {
    onPhones: true,
  })
  const party = useQuery({
    queryKey: keys.party(partyId),
    queryFn: () => fetchParty(partyId),
  })
  const shown = party.data
  const canEdit = can(user, "party_write")

  // An archived supplier belongs to the register's Archived view.
  const registerView = shown && !shown.is_active ? "archived" : undefined
  const goBack = useRecordPageBack(() => {
    void navigate({ to: "/suppliers", search: { view: registerView } })
  })

  return (
    <RecordPage
      label="Supplier"
      onBack={goBack}
      headerActions={
        shown ? (
          <PartySheetHeaderActions
            kind="supplier"
            party={shown}
            layout="page"
            showLayout={sheetLayout.showMenu}
            onLayoutChange={(layout) => {
              sheetLayout.setLayout(layout)
              if (layout === "drawer")
                void navigate({
                  to: "/suppliers",
                  search: { supplier: partyId, view: registerView },
                  replace: true,
                })
            }}
          />
        ) : undefined
      }
      aside={
        shown ? (
          <SupplierSections key={shown.id} party={shown} layout="page" />
        ) : undefined
      }
    >
      <QueryGate
        isPending={!shown && party.isPending}
        error={shown ? null : party.error}
        onRetry={() => void party.refetch()}
        isRetrying={party.isFetching}
        recovery="This supplier could not be loaded. Check the connection and try again."
      >
        {shown ? (
          <>
            <RecordPageIdentity
              leading={
                <PartyProfileButton
                  party={shown}
                  canEdit={canEdit}
                  size="hero"
                />
              }
              title={shown.display_name}
              description={shown.is_active ? undefined : "Archived"}
            >
              <SupplierActionChips party={shown} rows />
            </RecordPageIdentity>
            <RecordPageDetails>
              <StaleRecordAlert query={party} noun="supplier" />
              <SupplierDetails
                party={shown}
                books={user ? isBooksRole(user.role) : false}
                canEdit={canEdit}
              />
            </RecordPageDetails>
          </>
        ) : null}
      </QueryGate>
    </RecordPage>
  )
}
