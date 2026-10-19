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
import { PartyProfileButton } from "./party-avatar"
import { PartySheetHeaderActions } from "./party-sheet-actions"
import {
  CustomerActionChips,
  CustomerDetails,
  CustomerSections,
} from "./customer-side-sheet"
import { CUSTOMER_LAYOUT_STORAGE_KEY } from "./party-sheet-model"

/**
 * A customer's full page (`/customers/<id>`), the Full page layout of the
 * customer sheet (`RecordPage`): the picture and name, the one-tap actions
 * and every detail in the left column; the sections (Notes, Documents,
 * Balance, Account) as tabs on the right. Back returns to where the page
 * was opened from (the register, with its view and filters), or to the
 * register when the page was opened directly. Choosing Drawer goes back to
 * the register with the sheet open.
 */
export function CustomerPage({ partyId }: { partyId: string }) {
  const navigate = useNavigate()
  const { user } = useAuth()
  const sheetLayout = useSheetLayout(CUSTOMER_LAYOUT_STORAGE_KEY, {
    onPhones: true,
  })
  const party = useQuery({
    queryKey: keys.party(partyId),
    queryFn: () => fetchParty(partyId),
  })
  const shown = party.data

  // An archived customer belongs to the register's Archived view.
  const registerView = shown && !shown.is_active ? "archived" : undefined
  const goBack = useRecordPageBack(() => {
    void navigate({ to: "/customers", search: { view: registerView } })
  })

  return (
    <RecordPage
      label="Customer"
      onBack={goBack}
      headerActions={
        shown ? (
          <PartySheetHeaderActions
            kind="customer"
            party={shown}
            layout="page"
            showLayout={sheetLayout.showMenu}
            onLayoutChange={(layout) => {
              sheetLayout.setLayout(layout)
              if (layout === "drawer")
                void navigate({
                  to: "/customers",
                  search: { customer: partyId, view: registerView },
                  replace: true,
                })
            }}
          />
        ) : undefined
      }
      aside={
        shown ? (
          <CustomerSections key={shown.id} party={shown} layout="page" />
        ) : undefined
      }
    >
      <QueryGate
        isPending={!shown && party.isPending}
        error={shown ? null : party.error}
        onRetry={() => void party.refetch()}
        isRetrying={party.isFetching}
        recovery="This customer could not be loaded. Check the connection and try again."
      >
        {shown ? (
          <>
            <RecordPageIdentity
              leading={
                <PartyProfileButton
                  party={shown}
                  canEdit={can(user, "party_write")}
                  size="hero"
                />
              }
              title={shown.display_name}
              description={shown.is_active ? undefined : "Archived"}
            >
              <CustomerActionChips party={shown} rows />
            </RecordPageIdentity>
            <RecordPageDetails>
              <StaleRecordAlert query={party} noun="customer" />
              <CustomerDetails
                party={shown}
                canEdit={can(user, "party_write")}
              />
            </RecordPageDetails>
          </>
        ) : null}
      </QueryGate>
    </RecordPage>
  )
}
