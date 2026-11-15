import { useQuery } from "@tanstack/react-query"
import { useNavigate } from "@tanstack/react-router"
import { HugeiconsIcon } from "@hugeicons/react"
import {
  DeliveryReturn01Icon,
  ShoppingBag01Icon,
} from "@hugeicons/core-free-icons"

import { CopyableId } from "@/components/copyable-id"
import { IconTile } from "@/components/icon-tile"
import {
  RecordPage,
  RecordPageDetails,
  RecordPageIdentity,
  StaleRecordAlert,
} from "@/components/record-page"
import { useRecordPageBack } from "@/components/record-page-model"
import { useSheetLayout } from "@/components/record-sheet-model"
import { fetchDocument, fetchParties } from "@/lib/api"
import { useAuth } from "@/lib/auth"
import { can } from "@/lib/permissions"
import { keys } from "@/lib/query-keys"
import type { DocumentView } from "@/lib/types"
import { PURCHASE_LAYOUT_STORAGE_KEY } from "./purchase-bill-model"
import { partyName } from "./purchase-bill-search"
import {
  PurchaseActionChips,
  PurchaseDetails,
  PurchaseHeaderActions,
  PurchasePrint,
  PurchaseSections,
} from "./purchase-bill-sheet"

/**
 * A saved purchase or supplier return on its full page (`/documents/<id>`),
 * the Full page layout of its sheet, laid out like the customer's
 * (`RecordPage`): the number, Return and Print, and every detail in the
 * left column; Items, Serial numbers, Returns and Activity as tabs on the
 * right. Back returns to where the page was opened from, or to the register
 * when the page was opened directly. Choosing Drawer goes back to the
 * register with the sheet open; Return starts the return task there.
 */
export function PurchasePage({ document }: { document: DocumentView }) {
  const navigate = useNavigate()
  const { user } = useAuth()
  const sheetLayout = useSheetLayout(PURCHASE_LAYOUT_STORAGE_KEY, {
    onPhones: true,
  })
  const query = useQuery({
    queryKey: keys.document(document.id),
    queryFn: () => fetchDocument(document.id),
  })
  const parties = useQuery({ queryKey: keys.parties, queryFn: fetchParties })
  const isReturn = document.doc_type === "purchase_return"
  const register = isReturn ? { view: "returns" as const } : {}
  const goBack = useRecordPageBack(() => {
    void navigate({ to: "/purchases", search: register })
  })
  const party = partyName(document, parties.data ?? [])
  const canReturn = can(user, "purchase_record")

  return (
    <div className="purchase-browser">
      <div className="no-print">
        <RecordPage
          label={isReturn ? "Return" : "Purchase"}
          onBack={goBack}
          headerActions={
            <PurchaseHeaderActions
              header={document}
              bill={document}
              layout="page"
              showLayout={sheetLayout.showMenu}
              onLayoutChange={(layout) => {
                sheetLayout.setLayout(layout)
                if (layout === "drawer")
                  void navigate({
                    to: "/purchases",
                    search: { ...register, bill: document.id },
                    replace: true,
                  })
              }}
            />
          }
          aside={
            <PurchaseSections
              bill={document}
              party={party}
              layout="page"
              onOpenBill={(id) =>
                void navigate({
                  to: "/documents/$documentId",
                  params: { documentId: id },
                })
              }
            />
          }
        >
          <RecordPageIdentity
            leading={
              <IconTile size="hero">
                <HugeiconsIcon
                  icon={isReturn ? DeliveryReturn01Icon : ShoppingBag01Icon}
                  aria-hidden="true"
                />
              </IconTile>
            }
            title={document.doc_number}
            description={<bdi dir="auto">{party}</bdi>}
          >
            <PurchaseActionChips
              bill={document}
              rows
              onReturn={
                canReturn
                  ? (id) =>
                      void navigate({
                        to: "/purchases",
                        search: { returnFor: id },
                      })
                  : undefined
              }
            />
          </RecordPageIdentity>
          <RecordPageDetails>
            <StaleRecordAlert
              query={query}
              noun={isReturn ? "return" : "purchase"}
            />
            <PurchaseDetails bill={document} party={party} />
            <div className="flex flex-wrap items-center gap-2">
              <CopyableId value={document.id} label="Support reference" />
            </div>
          </RecordPageDetails>
        </RecordPage>
      </div>
      <PurchasePrint bill={document} party={party} />
    </div>
  )
}
