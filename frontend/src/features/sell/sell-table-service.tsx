import type { Dispatch, SetStateAction } from "react"
import { type IconSvgElement } from "@hugeicons/react"
import {
  Motorbike01Icon,
  Restaurant01Icon,
  ShoppingBag01Icon,
} from "@hugeicons/core-free-icons"

import { AppSelect } from "@/components/app-select"
import { CountStepper } from "@/components/quantity-stepper"
import { SegmentedChoice } from "@/components/segmented-choice"
import { Button } from "@/components/ui/button"
import { Field, FieldLabel } from "@/components/ui/field"
import type { OrderType, SalesChannel } from "@/lib/types"

import { ORDER_TYPE_LABELS } from "./kitchen-ticket"
import { MAX_SALE_GUESTS } from "./sale-lines"
import { SellTablePicker } from "./sell-table-picker"

/** The order tiles' icons, above their words. */
const ORDER_TYPE_ICONS: Readonly<Record<OrderType, IconSvgElement>> = {
  dine_in: Restaurant01Icon,
  takeaway: ShoppingBag01Icon,
  delivery: Motorbike01Icon,
}

/**
 * Table service fields above the cart: order type, delivery app, table,
 * guests and a kitchen ticket reprint. The Sell workspace owns every value.
 */
export function SellTableService({
  disabled,
  orderType,
  orderTypes,
  onOrderTypeChange,
  channelsOffered,
  saleChannel,
  switchChannel,
  tableLabel,
  onTableLabelChange,
  openTableOrders,
  onTablesOpen,
  guests,
  setGuests,
  canReprint,
  onReprint,
}: {
  /** A held order is saving or resuming. */
  disabled: boolean
  orderType: OrderType | ""
  orderTypes: readonly OrderType[]
  onOrderTypeChange: (orderType: OrderType) => void
  channelsOffered: readonly SalesChannel[]
  saleChannel: SalesChannel | null
  switchChannel: (channel: SalesChannel | null) => void
  tableLabel: string
  onTableLabelChange: (tableLabel: string) => void
  /** Tables with another open order, and that order's number. */
  openTableOrders: ReadonlyMap<string, number | null>
  onTablesOpen: () => void
  /** Dine-in guests as typed; blank leaves it off the receipt. */
  guests: string
  setGuests: Dispatch<SetStateAction<string>>
  /** The order already went to the kitchen. */
  canReprint: boolean
  onReprint: () => void
}) {
  return (
    <div className="flex min-w-0 flex-col gap-3">
      {/* Dine in, Takeaway, Delivery as tiles, icon over word
          (owner direction, 5 Dec 2026). */}
      <SegmentedChoice
        label="Order"
        size="tile"
        fill
        value={orderType}
        options={orderTypes.map((type) => ({
          value: type,
          text: ORDER_TYPE_LABELS[type],
          icon: ORDER_TYPE_ICONS[type],
          disabled,
        }))}
        onValueChange={(value) => {
          const next = orderTypes.find((type) => type === value)
          if (!next) return
          if (next !== "delivery") switchChannel(null)
          onOrderTypeChange(next)
        }}
      />
      {orderType === "delivery" && channelsOffered.length ? (
        <Field>
          <FieldLabel htmlFor="sell-channel">Delivered by</FieldLabel>
          <AppSelect
            id="sell-channel"
            value={saleChannel?.id ?? ""}
            placeholder="Choose"
            clearLabel="No app"
            disabled={disabled}
            options={channelsOffered.map((channel) => ({
              value: channel.id,
              label: channel.name,
            }))}
            onChange={(value) =>
              switchChannel(
                channelsOffered.find((channel) => channel.id === value) ?? null
              )
            }
          />
        </Field>
      ) : null}
      {orderType === "dine_in" || tableLabel ? (
        <div className="grid min-w-0 grid-cols-[minmax(0,1fr)_8rem] items-end gap-3">
          <Field className="min-w-0">
            <FieldLabel htmlFor="sell-table-label">Table</FieldLabel>
            <SellTablePicker
              id="sell-table-label"
              value={tableLabel}
              disabled={disabled}
              openOrders={openTableOrders}
              onOpen={onTablesOpen}
              onChange={onTableLabelChange}
            />
          </Field>
          {orderType === "dine_in" ? (
            <Field>
              <FieldLabel id="sell-guests-label">Guests</FieldLabel>
              <CountStepper
                label="Guests"
                counts
                size="field"
                removes={false}
                min={0}
                count={guests || "–"}
                disabled={disabled}
                onStep={(direction) =>
                  setGuests((current) => {
                    const next = (Number(current) || 0) + direction
                    return next < 1
                      ? ""
                      : String(Math.min(next, MAX_SALE_GUESTS))
                  })
                }
              />
            </Field>
          ) : null}
        </div>
      ) : null}
      {canReprint ? (
        <Button
          type="button"
          variant="ghost"
          className="self-start"
          disabled={disabled}
          onClick={onReprint}
        >
          Reprint ticket
        </Button>
      ) : null}
    </div>
  )
}
