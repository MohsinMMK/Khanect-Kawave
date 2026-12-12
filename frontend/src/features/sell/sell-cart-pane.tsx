import type { useSellAddonPanels } from "./use-sell-addon-panels"
import type { useSaleLineEdits } from "./use-sale-line-edits"
import { Button } from "@/components/ui/button"
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyTitle,
} from "@/components/ui/empty"
import { SellCart, type CartLine } from "./sell-cart"
import { SellCartHeader, type SellOrderTitle } from "./sell-cart-header"
import type { useAddonsPanel } from "./use-addons-panel"
import { lineAmount } from "./sale-lines"
import { kitchenTicketChanges, printKitchenTicket } from "./kitchen-ticket"
import type { SaleOrder } from "./use-sale-order"

/** The sale beside its items: the order and its cart. */
export function SellCartPane({
  saleOrder,
  orderTitle,
  customerName,
  onDiscard,
  checkoutPending,
  cartEditPending,
  onCartEditPending,
  lines,
  promotionReviewRequired,
  facts,
  warranty,
  variantImages,
  addonItems,
  addons,
  lineEdits,
  addonPanels,
  onItems,
}: {
  saleOrder: SaleOrder
  orderTitle: SellOrderTitle
  customerName: string | undefined
  onDiscard: () => void
  checkoutPending: boolean
  cartEditPending: boolean
  onCartEditPending: (pending: boolean) => void
  lines: CartLine[]
  promotionReviewRequired: boolean
  facts: Parameters<typeof SellCart>[0]["facts"]
  warranty: Parameters<typeof SellCart>[0]["warranty"]
  variantImages: Parameters<typeof SellCart>[0]["images"]
  addonItems: Parameters<typeof SellCart>[0]["addonItems"]
  addons: ReturnType<typeof useAddonsPanel>["addons"]
  lineEdits: ReturnType<typeof useSaleLineEdits>
  addonPanels: ReturnType<typeof useSellAddonPanels>
  /** The cart replaces the items (a phone): the way back to them. */
  onItems?: () => void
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
  const { tableService, orderType, tableLabel, kitchenSent } = saleOrder
  return (
    <fieldset
      // A cart line saving on its own keeps its fields, and the seller's
      // focus; everything else waits on checkoutPending.
      disabled={checkoutPending && !cartEditPending}
      className="min-w-0"
    >
      <section
        aria-labelledby="sale-cart-heading"
        className="flex min-w-0 flex-col gap-4"
      >
        <SellCartHeader
          {...orderTitle}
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
          <Empty variant="compact" kind="nothing-yet" className="min-h-64">
            <EmptyHeader>
              <EmptyTitle>No items yet</EmptyTitle>
              <EmptyDescription>Add an item from the list.</EmptyDescription>
            </EmptyHeader>
            {onItems ? (
              <EmptyContent>
                <Button type="button" variant="outline" onClick={onItems}>
                  Back to items
                </Button>
              </EmptyContent>
            ) : null}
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
    </fieldset>
  )
}
