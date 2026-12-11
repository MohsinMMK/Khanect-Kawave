import { Button } from "@/components/ui/button"
import { CustomerCombobox } from "@/features/parties/customer-combobox"
import type { Party, SalesChannel, SellCustomer } from "@/lib/types"

import { SellTableService } from "./sell-table-service"
import type { SaleOrder } from "./use-sale-order"

/**
 * The order and customer choices behind the sale's name (owner direction,
 * 11 Dec 2026), in the cart and on the checkout's bill. They wait while the
 * sale saves.
 */
export function SellOrderOptions({
  saleOrder,
  tablesLocked,
  channelsOffered,
  saleChannel,
  switchChannel,
  openTableOrders,
  onTablesOpen,
  partyId,
  pendingPartyId,
  onChangeCustomer,
  parties,
  canAddCustomer,
  checkoutPending,
}: {
  saleOrder: SaleOrder
  tablesLocked: boolean
  channelsOffered: SalesChannel[]
  saleChannel: SalesChannel | null
  switchChannel: (channel: SalesChannel | null) => void
  openTableOrders: ReadonlyMap<string, number | null>
  onTablesOpen: () => void
  partyId: string
  pendingPartyId: string | null
  /** Chooses a customer; "" leaves the sale without one. */
  onChangeCustomer: (partyId: string) => void
  parties: readonly (SellCustomer | Party)[]
  /** Whether this person may add a customer from the picker. */
  canAddCustomer: boolean
  checkoutPending: boolean
}) {
  return (
    <div className="flex min-w-0 flex-col gap-4">
      {saleOrder.tableService ? (
        <SellTableService
          disabled={tablesLocked || checkoutPending}
          orderType={saleOrder.orderType}
          orderTypes={saleOrder.orderTypes}
          onOrderTypeChange={saleOrder.setOrderType}
          channelsOffered={channelsOffered}
          saleChannel={saleChannel}
          switchChannel={switchChannel}
          tableLabel={saleOrder.tableLabel}
          onTableLabelChange={saleOrder.setTableLabel}
          openTableOrders={openTableOrders}
          onTablesOpen={() => onTablesOpen()}
          guests={saleOrder.guests}
          setGuests={saleOrder.setGuests}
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
}
