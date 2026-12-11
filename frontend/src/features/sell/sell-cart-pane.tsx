import type { useSellAddonPanels } from "./use-sell-addon-panels"
import type { useSaleLineEdits } from "./use-sale-line-edits"
import { type ReactNode } from "react"
import { Empty, EmptyHeader, EmptyTitle } from "@/components/ui/empty"
import { Button } from "@/components/ui/button"
import type {
  DocumentView,
  Party,
  SalesChannel,
  SellCustomer,
} from "@/lib/types"
import { CustomerCombobox } from "@/features/parties/customer-combobox"
import { SellCart, type CartLine } from "./sell-cart"
import { SellTableService } from "./sell-table-service"
import { SellCartHeader } from "./sell-cart-header"
import { cartHeaderSubtitle, cartHeaderTitle } from "./sell-cart-title"
import type { useAddonsPanel } from "./use-addons-panel"
import { lineAmount } from "./sale-lines"
import { kitchenTicketChanges, printKitchenTicket } from "./kitchen-ticket"
import { SellCompletionBody } from "./sell-cart-bar"
import type { SaleOrder } from "./use-sale-order"

/** The sale beside its items: the order, its cart, and its review once staff continue. */
export function SellCartPane({
  saleOrder,
  checkoutStep,
  tablesLocked,
  channelsOffered,
  saleChannel,
  switchChannel,
  openTableOrders,
  onTablesOpen,
  partyId,
  customerName,
  pendingPartyId,
  onChangeCustomer,
  parties,
  canAddCustomer,
  orderNumber,
  subtitle,
  onDiscard,
  checkoutPending,
  cartEditPending,
  onCartEditPending,
  postedSale,
  changeDue,
  lines,
  promotionReviewRequired,
  facts,
  warranty,
  variantImages,
  addonItems,
  addons,
  review,
  lineEdits,
  addonPanels,
}: {
  saleOrder: SaleOrder
  checkoutStep: number
  tablesLocked: boolean
  channelsOffered: SalesChannel[]
  saleChannel: SalesChannel | null
  switchChannel: (channel: SalesChannel | null) => void
  openTableOrders: ReadonlyMap<string, number | null>
  onTablesOpen: () => void
  partyId: string
  customerName: string | undefined
  pendingPartyId: string | null
  /** Chooses a customer; "" leaves the sale without one. */
  onChangeCustomer: (partyId: string) => void
  parties: readonly (SellCustomer | Party)[]
  /** Whether this person may add a customer from the picker. */
  canAddCustomer: boolean
  /** The open order's number, once the order was saved. */
  orderNumber: number | null
  /** Replaces the header's line under the title (a hotel stay's room and dates). */
  subtitle?: string
  onDiscard: () => void
  checkoutPending: boolean
  cartEditPending: boolean
  onCartEditPending: (pending: boolean) => void
  postedSale: DocumentView | null
  changeDue: string
  lines: CartLine[]
  promotionReviewRequired: boolean
  facts: Parameters<typeof SellCart>[0]["facts"]
  warranty: Parameters<typeof SellCart>[0]["warranty"]
  variantImages: Parameters<typeof SellCart>[0]["images"]
  addonItems: Parameters<typeof SellCart>[0]["addonItems"]
  addons: ReturnType<typeof useAddonsPanel>["addons"]
  review: ReactNode
  lineEdits: ReturnType<typeof useSaleLineEdits>
  addonPanels: ReturnType<typeof useSellAddonPanels>
}) {
  const { lineAddonPanel, onLineAddons } = addonPanels
  const {
    removeLine,
    confirmLine,
    saveAccessoryEdit,
    saveServiceEdit,
    saveDeviceEdit,
    saveLineNote,
    markNoteInvalid,
    changeLineItem,
  } = lineEdits
  const {
    tableService,
    orderType,
    setOrderType,
    orderTypes,
    tableLabel,
    setTableLabel,
    guests,
    setGuests,
    kitchenSent,
  } = saleOrder
  const channelName = saleChannel?.name
  // A customer no longer in the list still shows as one.
  const shownCustomer = customerName ?? (partyId ? "Customer" : undefined)
  const title = cartHeaderTitle({
    tableService,
    orderType,
    tableLabel,
    channelName,
    customerName: shownCustomer,
  })
  const titleIsCustomer = !tableService
  const headerSubtitle =
    subtitle ??
    cartHeaderSubtitle({
      tableService,
      orderType,
      tableLabel,
      channelName,
      guests,
      orderNumber,
      itemCount: lines.length,
      customerName: shownCustomer,
      titleIsCustomer,
    })
  // The order and customer choices live in the title's popover (owner
  // direction, 11 Dec 2026), and wait while the sale saves.
  const options = (
    <div className="flex min-w-0 flex-col gap-4">
      {tableService ? (
        <SellTableService
          disabled={tablesLocked || checkoutPending}
          orderType={orderType}
          orderTypes={orderTypes}
          onOrderTypeChange={setOrderType}
          channelsOffered={channelsOffered}
          saleChannel={saleChannel}
          switchChannel={switchChannel}
          tableLabel={tableLabel}
          onTableLabelChange={setTableLabel}
          openTableOrders={openTableOrders}
          onTablesOpen={() => onTablesOpen()}
          guests={guests}
          setGuests={setGuests}
        />
      ) : null}
      <div className="flex min-w-0 flex-col gap-2">
        <CustomerCombobox
          id="sell-cart-customer"
          value={pendingPartyId ?? (partyId || null)}
          onChange={(next) => onChangeCustomer(next ?? "")}
          placeholder="Walk-in customer"
          parties={parties}
          disabled={checkoutPending || pendingPartyId !== null}
          canAdd={canAddCustomer}
        />
        {partyId ? (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="self-start"
            disabled={checkoutPending || pendingPartyId !== null}
            onClick={() => onChangeCustomer("")}
          >
            Remove customer
          </Button>
        ) : null}
      </div>
    </div>
  )
  return (
    <div className="flex min-w-0 flex-col gap-4">
      <fieldset
        // A cart line saving on its own keeps its fields, and the
        // seller's focus; everything else waits on checkoutPending.
        disabled={checkoutPending && !cartEditPending}
        className="min-w-0"
      >
        {postedSale ? (
          <SellCompletionBody postedSale={postedSale} changeDue={changeDue} />
        ) : checkoutStep === 0 ? (
          <section
            aria-labelledby="sale-cart-heading"
            className="flex min-w-0 flex-col gap-4"
          >
            <SellCartHeader
              title={title}
              subtitle={headerSubtitle}
              options={options}
              optionsDisabled={
                checkoutPending || (tableService && tablesLocked)
              }
              canReprint={kitchenSent.length > 0}
              onReprint={() =>
                void printKitchenTicket({
                  changes: kitchenTicketChanges([], kitchenSent),
                  tableLabel,
                  orderType,
                  title: "Kitchen · reprint",
                  customerName,
                })
              }
              onDiscard={onDiscard}
              discardDisabled={checkoutPending}
            />
            {lines.length === 0 ? (
              <Empty variant="compact">
                <EmptyHeader>
                  <EmptyTitle>No items yet</EmptyTitle>
                </EmptyHeader>
              </Empty>
            ) : (
              <SellCart
                lines={lines}
                lineAmount={lineAmount}
                onRemove={removeLine}
                onConfirm={confirmLine}
                onSaveAccessory={saveAccessoryEdit}
                onSaveService={saveServiceEdit}
                onSaveDevice={saveDeviceEdit}
                locked={checkoutPending || promotionReviewRequired}
                onEditPendingChange={onCartEditPending}
                facts={facts}
                onChangeItem={changeLineItem}
                warranty={warranty}
                onSaveNote={tableService ? saveLineNote : undefined}
                onNoteInvalid={tableService ? markNoteInvalid : undefined}
                images={variantImages}
                addonItems={addonItems}
                addonsOpenKey={
                  addons?.place === "line" ? (addons.lineKey ?? null) : null
                }
                addonPanel={lineAddonPanel()}
                onAddons={onLineAddons}
              />
            )}
          </section>
        ) : null}
        {review}
      </fieldset>
    </div>
  )
}
