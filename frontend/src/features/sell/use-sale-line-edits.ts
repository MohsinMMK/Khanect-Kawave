import { resolvePrice } from "@/lib/api"
import { addMoney } from "@/lib/money"
import type { SellVariant } from "@/lib/types"
import type {
  AccessoryCartLine,
  DeviceCartLine,
  ServiceCartLine,
} from "./sale-lines"
import { useCallback } from "react"
import type { CartLine } from "./sell-cart"
import {
  editAccessoryLine,
  editPricedLine,
  planAccessoryRepeat,
  SOLD_OUT_ITEM_MESSAGE,
} from "./sale-item-lookup"
import {
  lineOptionsKey,
  optionsTotal,
  resolvedWithOptions,
} from "./item-options"
import { cartLineId, clearResolvedRepeats } from "./sale-lines"
import type { Dispatch, RefObject, SetStateAction } from "react"
import type { SaleOrder } from "./use-sale-order"

/** The cart's own edits: prices, quantities, notes and removing a line. */
export function useSaleLineEdits({
  lines,
  setLines,
  itemEntryRef,
  invalidNotes,
  partyId,
  canOverridePrice,
  committedLines,
  customerChangeSequence,
  itemsById,
  itemTitles,
}: {
  lines: CartLine[]
  setLines: Dispatch<SetStateAction<CartLine[]>>
  itemEntryRef: RefObject<HTMLFieldSetElement | null>
  invalidNotes: SaleOrder["invalidNotes"]
  partyId: string
  canOverridePrice: boolean
  /** The committed cart, read after an await. */
  committedLines: RefObject<CartLine[]>
  /** Counts customer changes, so a price for the one before is dropped. */
  customerChangeSequence: RefObject<number>
  itemsById: ReadonlyMap<string, SellVariant>
  itemTitles: ReadonlyMap<string, string>
}) {
  const removeLine = useCallback(
    (key: string) => {
      setLines((current) =>
        clearResolvedRepeats(current.filter((item) => item.key !== key))
      )
      if (lines.length === 1) {
        itemEntryRef.current
          ?.querySelector<HTMLElement>(
            '[data-sell-body] input, [data-sell-body] [role="combobox"]'
          )
          ?.focus({ preventScroll: true })
      }
    },
    [itemEntryRef, lines.length, setLines]
  )
  const markNoteInvalid = useCallback(
    (key: string, invalid: boolean) => {
      if (invalid) invalidNotes.current.add(key)
      else invalidNotes.current.delete(key)
    },
    [invalidNotes]
  )
  const saveLineNote = useCallback(
    (key: string, note: string) => {
      setLines((current) =>
        current.map((item) => {
          if (item.key !== key) return item
          const { note: _previous, ...rest } = item
          return (note ? { ...rest, note } : rest) as CartLine
        })
      )
    },
    [setLines]
  )
  const confirmLine = useCallback(
    (key: string) => {
      setLines((current) =>
        current.map((item) =>
          item.key === key ? { ...item, price_needs_confirmation: false } : item
        )
      )
    },
    [setLines]
  )

  const saveAccessoryEdit = useCallback(
    async (
      key: string,
      quantity: string,
      unitPrice: string
    ): Promise<string | null> => {
      const line = lines.find(
        (item): item is AccessoryCartLine =>
          item.key === key && item.kind === "accessory"
      )
      if (!line) return "Line is no longer in the cart"
      const result = await editAccessoryLine({
        line,
        quantity,
        unitPrice,
        customerId: partyId,
        canOverridePrice,
      })
      // The line took another size meanwhile: this price is the old one's.
      const now = committedLines.current.find((item) => item.key === key)
      if (now?.kind === "accessory" && now.variant_id !== line.variant_id)
        return "The item changed. Check the quantity and price."
      if (!result.ok) return result.message
      setLines((current) =>
        current.map((item) =>
          item.key === key &&
          item.kind === "accessory" &&
          item.variant_id === line.variant_id
            ? { ...item, ...result.patch }
            : item
        )
      )
      return null
    },
    [lines, partyId, canOverridePrice, committedLines, setLines]
  )

  const saveServiceEdit = useCallback(
    async (key: string, unitPrice: string): Promise<string | null> => {
      const line = lines.find(
        (item): item is ServiceCartLine =>
          item.key === key && item.kind === "service"
      )
      if (!line) return "Line is no longer in the cart"
      const result = await editPricedLine({
        line,
        unitPrice,
        customerId: partyId,
        canOverridePrice,
      })
      if (!result.ok) return result.message
      setLines((current) =>
        current.map((item) =>
          item.key === key && item.kind === "service"
            ? { ...item, ...result.patch }
            : item
        )
      )
      return null
    },
    [lines, partyId, canOverridePrice, setLines]
  )

  const saveDeviceEdit = useCallback(
    async (key: string, unitPrice: string): Promise<string | null> => {
      const line = lines.find(
        (item): item is DeviceCartLine =>
          item.key === key && item.kind === "device"
      )
      if (!line) return "Line is no longer in the cart"
      const result = await editPricedLine({
        line,
        unitPrice,
        customerId: partyId,
        canOverridePrice,
      })
      if (!result.ok) return result.message
      setLines((current) =>
        current.map((item) =>
          item.key === key && item.kind === "device"
            ? { ...item, ...result.patch }
            : item
        )
      )
      return null
    },
    [lines, partyId, canOverridePrice, setLines]
  )

  /**
   * Swaps a line's item for another size of it (owner direction, 11 Dec
   * 2026): the line keeps its quantity, add-ons and note and takes the new
   * size's saved price, or joins the line that already sells it.
   */
  const changeLineItem = useCallback(
    async (key: string, variantId: string): Promise<string | null> => {
      const found = () =>
        committedLines.current.find(
          (item): item is AccessoryCartLine =>
            item.key === key && item.kind === "accessory"
        )
      const before = found()
      const item = itemsById.get(variantId)
      if (!before || !item) return "Line is no longer in the cart"
      if (before.variant_id === variantId) return null
      if (item.sold_out) return SOLD_OUT_ITEM_MESSAGE
      const title = itemTitles.get(variantId) ?? item.product_name
      const another = `Remove this line and add ${title} instead.`
      if (
        before.pack_version_id ||
        before.discount_amount ||
        before.discount_percent ||
        before.attention ||
        item.base_unit_symbol !== before.base_unit_symbol
      )
        return another
      const sequence = customerChangeSequence.current
      let saved
      try {
        saved = await resolvePrice("variant", variantId, partyId || undefined)
      } catch {
        return "Could not read the price. Try again."
      }
      const line = found()
      if (!line || customerChangeSequence.current !== sequence)
        return "The sale changed. Choose again."
      if (!saved.price) return `No saved price. ${another}`
      const price = addMoney(saved.price, optionsTotal(line.options ?? []))
      const repeat = planAccessoryRepeat({
        lines: committedLines.current.filter((other) => other.key !== key),
        variantId,
        packVersionId: undefined,
        quantity: line.quantity,
        unitPrice: price,
        title,
        optionsKey: lineOptionsKey(line),
      })
      if (repeat.kind === "refused") return repeat.message
      // Joining would drop this line's own note.
      if (repeat.kind === "merge" && line.note)
        return `${title} is already in the cart. Change that line, or remove this line's note first.`
      setLines((current) =>
        repeat.kind === "merge"
          ? current
              .filter((other) => other.key !== key)
              .map((other) =>
                other.key === repeat.line.key && other.kind === "accessory"
                  ? { ...other, quantity: repeat.quantity }
                  : other
              )
          : current.map((other) =>
              other.key === key && other.kind === "accessory"
                ? {
                    ...other,
                    variant_id: variantId,
                    label: title,
                    item_code: item.sku,
                    unit_price: price,
                    price_source: resolvedWithOptions(saved, other.options),
                    price_overridden: false,
                    price_needs_confirmation: false,
                  }
                : other
            )
      )
      // The line the two became takes the keyboard from the one that left.
      if (repeat.kind === "merge") {
        const joined = cartLineId(repeat.line.key)
        requestAnimationFrame(() => {
          if (document.activeElement === document.body)
            document.getElementById(joined)?.focus({ preventScroll: true })
        })
      }
      return null
    },
    [
      committedLines,
      customerChangeSequence,
      itemsById,
      itemTitles,
      partyId,
      setLines,
    ]
  )

  return {
    changeLineItem,
    removeLine,
    markNoteInvalid,
    saveLineNote,
    confirmLine,
    saveAccessoryEdit,
    saveServiceEdit,
    saveDeviceEdit,
  }
}
