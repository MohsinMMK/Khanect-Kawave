import { useCallback } from "react"
import { type CartLine } from "./sell-cart"
import { editAccessoryLine, editPricedLine } from "./sale-item-lookup"
import { clearResolvedRepeats } from "./sale-lines"
import type { Dispatch, RefObject, SetStateAction } from "react"
import type { useSaleOrder } from "./use-sale-order"

/** The cart's own edits: prices, quantities, notes and removing a line. */
export function useSaleLineEdits({
  lines,
  setLines,
  itemEntryRef,
  setLookup,
  setLookupError,
  invalidNotes,
  partyId,
  canOverridePrice,
}: {
  lines: CartLine[]
  setLines: Dispatch<SetStateAction<CartLine[]>>
  itemEntryRef: RefObject<HTMLFieldSetElement | null>
  setLookup: (identifier: string) => void
  setLookupError: (error: string | null) => void
  invalidNotes: ReturnType<typeof useSaleOrder>["invalidNotes"]
  partyId: string
  canOverridePrice: boolean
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
  const acceptScannedIdentifier = useCallback(
    (identifier: string) => {
      setLookup(identifier)
      setLookupError(null)
    },
    [setLookup, setLookupError]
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
        (item): item is Extract<CartLine, { kind: "accessory" }> =>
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
      if (!result.ok) return result.message
      setLines((current) =>
        current.map((item) =>
          item.key === key && item.kind === "accessory"
            ? { ...item, ...result.patch }
            : item
        )
      )
      return null
    },
    [lines, partyId, canOverridePrice, setLines]
  )

  const saveServiceEdit = useCallback(
    async (key: string, unitPrice: string): Promise<string | null> => {
      const line = lines.find(
        (item): item is Extract<CartLine, { kind: "service" }> =>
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
        (item): item is Extract<CartLine, { kind: "device" }> =>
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

  return {
    removeLine,
    acceptScannedIdentifier,
    markNoteInvalid,
    saveLineNote,
    confirmLine,
    saveAccessoryEdit,
    saveServiceEdit,
    saveDeviceEdit,
  }
}
