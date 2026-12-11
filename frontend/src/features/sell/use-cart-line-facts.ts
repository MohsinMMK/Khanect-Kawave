import { useMemo } from "react"
import { BedDoubleIcon } from "@hugeicons/core-free-icons"
import { useQuery } from "@tanstack/react-query"
import { useNavigate } from "@tanstack/react-router"

import { menuSectionIcon } from "@/features/catalog/menu-sections"
import { addDays } from "@/features/hotel/stays-model"
import { fetchStays } from "@/lib/api"
import { displayQuantity } from "@/lib/money"
import { keys } from "@/lib/query-keys"
import { shopToday } from "@/lib/shop-time"
import type { HeldKitchenStatus, SellVariant, Stay } from "@/lib/types"

import type { CartLineChoice, CartLineFacts } from "./cart-line-facts"
import { lineOptionsKey } from "./item-options"
import type { CartLine } from "./sell-cart"
import { groupSellProducts, itemSpec, sizeLabel } from "./sell-catalog"
import type { SellProduct } from "./sell-catalog"
import { variationPickers } from "./sell-variations"

/** The line id the server gives a stay's nights (`hotel_stays.rs`). */
const STAY_NIGHTS_LINE = "stay-nights"

/** How far ahead stays are read, as on the Front desk. */
const STAY_DAYS = 14

/** The name a product's only size is given (Add item), which tells nothing. */
const ONLY_SIZE = "standard"

const shortDay = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  timeZone: "UTC",
})
const dayOf = (date: string) => new Date(`${date}T00:00:00Z`)

/** A stay's dates in the cart's few words: "11–13 Dec". */
export function stayDates(stay: Pick<Stay, "arrives_on" | "departs_on">) {
  return shortDay.formatRange(dayOf(stay.arrives_on), dayOf(stay.departs_on))
}

/** The kitchen already has this line just as it stands. */
function sentAsIs(line: CartLine, sent: readonly CartLine[]): boolean {
  if (line.kind !== "accessory") return false
  const was = sent.find((item) => item.key === line.key)
  return (
    was?.kind === "accessory" &&
    was.variant_id === line.variant_id &&
    Number(was.quantity) === Number(line.quantity) &&
    (was.note ?? "") === (line.note ?? "") &&
    lineOptionsKey(was) === lineOptionsKey(line)
  )
}

/** What a line's item can be swapped for: one choice per variation, or its sizes. */
function lineChoices(
  product: SellProduct | undefined,
  item: SellVariant
): CartLineChoice[] {
  // Only what one line can hold in the other's place: a counted item never
  // becomes a device with its own number, nor a piece a weight.
  const sizes = (product?.sizes ?? []).filter(
    (size) =>
      size.tracking_mode === item.tracking_mode &&
      size.base_unit_symbol === item.base_unit_symbol
  )
  if (!product || sizes.length < 2) return []
  const pickers = variationPickers({ ...product, sizes }, item)
  if (pickers)
    return pickers.map((picker) => ({
      name: picker.name,
      value: item.id,
      options: picker.options.map((option) => ({
        // The chosen value keeps this item, so its row reads as chosen.
        value: option.value === picker.value ? item.id : option.itemId,
        label: option.value,
      })),
    }))
  return [
    {
      name: "Size",
      value: item.id,
      options: sizes.map((size) => ({
        value: size.id,
        label: sizeLabel(size),
      })),
    },
  ]
}

/**
 * What the shop knows about one line: its size apart from its name, whether
 * it takes the last in stock, and what its item can be swapped for. Only
 * what is known: an item missing from the till's list has no facts.
 */
export function cartLineFacts({
  line,
  lines,
  itemsById,
  products,
  kitchenSent,
  kitchenStatus,
}: {
  line: CartLine
  lines: readonly CartLine[]
  itemsById: ReadonlyMap<string, SellVariant>
  products: ReadonlyMap<string, SellProduct>
  kitchenSent: readonly CartLine[]
  kitchenStatus: HeldKitchenStatus | null
}): CartLineFacts | null {
  if (line.kind === "service") return null
  const item = itemsById.get(line.variant_id)
  if (line.kind === "device") {
    if (!item) return null
    const spec = itemSpec(item)
    // Two of the same model are told apart by their own number.
    const twin = lines.some(
      (other) =>
        other !== line &&
        other.kind === "device" &&
        other.variant_id === line.variant_id
    )
    return {
      title: item.product_name,
      details: [spec, ...(twin || !spec ? [line.identifier] : [])].filter(
        Boolean
      ),
    }
  }
  const facts: CartLineFacts = {}
  if (item) {
    if (item.category_icon) facts.icon = menuSectionIcon(item.category_icon)
    const spec = itemSpec(item)
    if (spec) {
      facts.title = item.product_name
      if (spec.toLocaleLowerCase() !== ONLY_SIZE) facts.details = [spec]
    }
    // A pack, a discount or a hotel's nights belong to their own item.
    if (
      !line.pack_version_id &&
      !line.discount_amount &&
      !line.discount_percent
    ) {
      const choices = lineChoices(products.get(item.product_id), item)
      if (choices.length) facts.choices = choices
    }
  }
  if (
    kitchenStatus !== "served" &&
    kitchenStatus &&
    sentAsIs(line, kitchenSent)
  )
    facts.status =
      kitchenStatus === "ready"
        ? { tone: "success", text: "Ready" }
        : { tone: "warning", text: "In the kitchen" }
  else if (
    item &&
    item.stock_mode !== "made_to_order" &&
    !line.pack_version_id
  ) {
    const left = Number(item.on_hand ?? Number.NaN)
    if (Number.isFinite(left) && left > 0 && Number(line.quantity) >= left)
      facts.status = {
        tone: "warning",
        text: `Last ${displayQuantity(item.on_hand ?? "")}`,
      }
  }
  return Object.keys(facts).length ? facts : null
}

/** A hotel bill's nights line reads as its room, with the guest's dates. */
export function stayLineFacts(
  line: CartLine,
  stay: Stay,
  onOpen: () => void
): CartLineFacts | null {
  if (line.kind !== "accessory" || line.key !== STAY_NIGHTS_LINE) return null
  const nights = Number(line.quantity)
  return {
    icon: BedDoubleIcon,
    title: `Room ${stay.room_label}`,
    details: [
      line.label,
      `${displayQuantity(line.quantity)} ${nights === 1 ? "night" : "nights"}`,
    ],
    stay: { text: stayDates(stay), onOpen },
  }
}

/** Each cart line's facts, and the stay a hotel's bill belongs to. */
export function useCartLineFacts({
  lines,
  itemsById,
  variants,
  kitchenSent,
  kitchenStatus,
  rooms,
  orderId,
}: {
  lines: readonly CartLine[]
  itemsById: ReadonlyMap<string, SellVariant>
  variants: readonly SellVariant[] | undefined
  kitchenSent: readonly CartLine[]
  kitchenStatus: HeldKitchenStatus | null
  /** The shop is a hotel. */
  rooms: boolean
  /** The open order on screen, which may be a guest's bill. */
  orderId: string | null
}): {
  facts: ReadonlyMap<string, CartLineFacts>
  /** "Room 101 · Until 13 Dec", while the order is a guest's bill. */
  staySummary: string | undefined
} {
  const navigate = useNavigate()
  const today = shopToday()
  const until = addDays(today, STAY_DAYS)
  const stays = useQuery({
    queryKey: [...keys.stays, today, until],
    queryFn: () => fetchStays(today, until),
    enabled: rooms && orderId !== null,
  })
  const stay = orderId
    ? stays.data?.stays.find((found) => found.open_bill_id === orderId)
    : undefined
  const products = useMemo(
    () =>
      new Map(
        groupSellProducts(variants ?? []).map((product) => [
          product.id,
          product,
        ])
      ),
    [variants]
  )
  const facts = useMemo(() => {
    const found = new Map<string, CartLineFacts>()
    for (const line of lines) {
      const known =
        (stay
          ? stayLineFacts(
              line,
              stay,
              () => void navigate({ to: "/front-desk" })
            )
          : null) ??
        cartLineFacts({
          line,
          lines,
          itemsById,
          products,
          kitchenSent,
          kitchenStatus,
        })
      if (known) found.set(line.key, known)
    }
    return found
  }, [lines, itemsById, products, kitchenSent, kitchenStatus, stay, navigate])
  return {
    facts,
    staySummary: stay
      ? `Room ${stay.room_label} · Until ${shortDay.format(dayOf(stay.departs_on))}`
      : undefined,
  }
}
