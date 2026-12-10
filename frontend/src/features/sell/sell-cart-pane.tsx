import { type ReactNode } from "react"
import { SectionTitle } from "@/components/workspace-heading"
import { Empty, EmptyHeader, EmptyTitle } from "@/components/ui/empty"
import { Button } from "@/components/ui/button"
import type { DocumentView, SalesChannel } from "@/lib/types"
import { SellCart, type CartLine } from "./sell-cart"
import { SellTableService } from "./sell-table-service"
import { useAddonsPanel } from "./use-addons-panel"
import { lineAmount } from "./sale-lines"
import { kitchenTicketChanges, printKitchenTicket } from "./kitchen-ticket"
import { SellCompletionBody } from "./sell-cart-bar"
import type { useSaleOrder } from "./use-sale-order"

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
  onRemoveCustomer,
  checkoutPending,
  cartEditPending,
  onCartEditPending,
  postedSale,
  changeDue,
  lines,
  promotionReviewRequired,
  removeLine,
  confirmLine,
  saveAccessoryEdit,
  saveServiceEdit,
  saveDeviceEdit,
  saveLineNote,
  markNoteInvalid,
  devicesShown,
  variantImages,
  addonItems,
  addons,
  lineAddonPanel,
  onLineAddons,
  review,
}: {
  saleOrder: ReturnType<typeof useSaleOrder>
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
  onRemoveCustomer: () => void
  checkoutPending: boolean
  cartEditPending: boolean
  onCartEditPending: (pending: boolean) => void
  postedSale: DocumentView | null
  changeDue: string
  lines: CartLine[]
  promotionReviewRequired: boolean
  removeLine: Parameters<typeof SellCart>[0]["onRemove"]
  confirmLine: Parameters<typeof SellCart>[0]["onConfirm"]
  saveAccessoryEdit: Parameters<typeof SellCart>[0]["onSaveAccessory"]
  saveServiceEdit: Parameters<typeof SellCart>[0]["onSaveService"]
  saveDeviceEdit: Parameters<typeof SellCart>[0]["onSaveDevice"]
  saveLineNote: Parameters<typeof SellCart>[0]["onSaveNote"]
  markNoteInvalid: Parameters<typeof SellCart>[0]["onNoteInvalid"]
  devicesShown: boolean
  variantImages: Parameters<typeof SellCart>[0]["images"]
  addonItems: Parameters<typeof SellCart>[0]["addonItems"]
  addons: ReturnType<typeof useAddonsPanel>["addons"]
  lineAddonPanel: () => Parameters<typeof SellCart>[0]["addonPanel"]
  onLineAddons: Parameters<typeof SellCart>[0]["onAddons"]
  review: ReactNode
}) {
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
  return (
    <div className="flex min-w-0 flex-col gap-4">
      {checkoutStep === 0 && tableService ? (
        <SellTableService
          disabled={tablesLocked}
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
        />
      ) : null}
      {checkoutStep === 0 && partyId ? (
        <div className="flex min-w-0 items-center justify-between gap-3">
          <p className="min-w-0 truncate text-sm">
            <span className="text-muted-foreground">Selling to </span>
            <bdi className="font-medium">
              {customerName ?? "the chosen customer"}
            </bdi>
          </p>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={checkoutPending || pendingPartyId !== null}
            onClick={() => onRemoveCustomer()}
          >
            Remove customer
          </Button>
        </div>
      ) : null}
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
            <div className="flex items-center gap-2">
              <SectionTitle id="sale-cart-heading">Your cart</SectionTitle>
            </div>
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
                devicesShown={devicesShown}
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
