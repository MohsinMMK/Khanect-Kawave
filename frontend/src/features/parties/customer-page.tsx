import { useQuery } from "@tanstack/react-query"
import { useCanGoBack, useNavigate, useRouter } from "@tanstack/react-router"

import { useSheetLayout } from "@/components/record-sheet-model"
import { QueryGate } from "@/components/query-state"
import { Button } from "@/components/ui/button"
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
  PAGE_RULE,
  StaleCustomerAlert,
} from "./customer-side-sheet"
import { CUSTOMER_LAYOUT_STORAGE_KEY } from "./party-sheet-model"

/**
 * A customer's full page (`/customers/<id>`), the Full page layout of the
 * customer sheet. It sits beside the sidebar like any page, laid out like a
 * CRM contact and banded like the sheet: Back beside "Customer", then the
 * large picture and name, the one-tap actions and every detail in the left
 * column; the sections (Notes, Documents, Balance, Account) as tabs on the
 * right. Narrow screens, phones included, stack the two columns.
 * Back returns to where the page was opened from (the register, with its
 * view and filters), or to the register when the page was opened directly.
 * Choosing Drawer goes back to the register with the sheet open.
 */
export function CustomerPage({ partyId }: { partyId: string }) {
  const router = useRouter()
  const navigate = useNavigate()
  const canGoBack = useCanGoBack()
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

  function goBack() {
    if (canGoBack) router.history.back()
    else void navigate({ to: "/customers", search: { view: registerView } })
  }

  return (
    <div className="-mx-4 -mt-6 sm:-mx-6 sm:-mt-8 xl:-mx-10 @4xl/page-frame:-mb-8 @4xl/page-frame:grid @4xl/page-frame:min-h-svh @4xl/page-frame:grid-cols-[minmax(28rem,34rem)_minmax(0,1fr)]">
      <section
        aria-label="Customer"
        className={`min-w-0 ${PAGE_RULE} @4xl/page-frame:border-e`}
      >
        {/* The header band matches the register's and the drawer's (64px
            on phones, 56px wider): Back and what is open, then the layout
            and More menus. */}
        <div
          className={`flex h-16 items-center gap-3 border-b ${PAGE_RULE} px-4 sm:px-6 md:h-14`}
        >
          <Button type="button" variant="outline" onClick={goBack}>
            Back
          </Button>
          <p className="font-heading text-lg font-medium">Customer</p>
          {shown ? (
            <div className="ms-auto flex shrink-0 items-center gap-1">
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
            </div>
          ) : null}
        </div>
        <QueryGate
          isPending={!shown && party.isPending}
          error={shown ? null : party.error}
          onRetry={() => void party.refetch()}
          isRetrying={party.isFetching}
          recovery="This customer could not be loaded. Check the connection and try again."
        >
          {shown ? (
            <>
              {/* The picture and name, large enough to read at a glance,
                  then the one-tap actions; 16px below the header line and
                  8px above the next, like the register's view row. */}
              <div
                className={`flex min-w-0 flex-col gap-3 border-b ${PAGE_RULE} px-4 pt-4 pb-2 sm:px-6 md:pb-0`}
              >
                <div className="flex min-w-0 items-center gap-4">
                  <PartyProfileButton
                    party={shown}
                    canEdit={can(user, "party_write")}
                    size="hero"
                  />
                  <div className="min-w-0">
                    <h1 className="font-heading text-2xl font-medium tracking-tight break-words">
                      {shown.display_name}
                    </h1>
                    {shown.is_active ? null : (
                      <p className="text-sm text-muted-foreground">Archived</p>
                    )}
                  </div>
                </div>
                <CustomerActionChips party={shown} rows />
              </div>
              <div className="flex min-w-0 flex-col gap-6 px-4 pt-4 pb-6 sm:px-6">
                {/* The sections' own headings sit under this one. */}
                <h2 className="sr-only">Details</h2>
                <StaleCustomerAlert party={party} />
                <CustomerDetails
                  party={shown}
                  canEdit={can(user, "party_write")}
                />
              </div>
            </>
          ) : null}
        </QueryGate>
      </section>
      {shown ? (
        <CustomerSections key={shown.id} party={shown} layout="page" />
      ) : null}
    </div>
  )
}
