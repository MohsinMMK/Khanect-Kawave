import { describe, expect, it } from "vite-plus/test"

import type { SellVariant, Stay } from "@/lib/types"

import type { CartLine } from "./sell-cart"
import { groupSellProducts } from "./sell-catalog"
import { cartLineFacts, stayDates, stayLineFacts } from "./use-cart-line-facts"

function cup(id: string, size: string, more: Partial<SellVariant> = {}) {
  return {
    id,
    product_id: "americano",
    product_name: "Americano",
    name: size,
    brand_name: "",
    attributes: [],
    is_active: true,
    base_selling_price: "12.00",
    stock_mode: "made_to_order",
    ...more,
  } as unknown as SellVariant
}

const small = cup("small", "Small")
const large = cup("large", "Large", { base_selling_price: "18.00" })

const line = (more: object = {}) =>
  ({
    key: "a",
    kind: "accessory",
    variant_id: "small",
    quantity: "1",
    unit_price: "12.00",
    label: "Americano Small",
    ...more,
  }) as unknown as CartLine

function facts(
  of: CartLine,
  {
    items = [small, large],
    sent = [],
    status = null,
  }: {
    items?: SellVariant[]
    sent?: CartLine[]
    status?: Parameters<typeof cartLineFacts>[0]["kitchenStatus"]
  } = {}
) {
  return cartLineFacts({
    line: of,
    lines: [of],
    itemsById: new Map(items.map((item) => [item.id, item])),
    products: new Map(
      groupSellProducts(items).map((product) => [product.id, product])
    ),
    kitchenSent: sent,
    kitchenStatus: status,
  })
}

describe("cartLineFacts", () => {
  it("tells the size apart from the name and offers the others", () => {
    const found = facts(line())!
    expect(found.title).toBe("Americano")
    expect(found.details).toEqual(["Small"])
    expect(found.choices).toEqual([
      {
        name: "Size",
        value: "small",
        options: [
          { value: "small", label: "Small" },
          { value: "large", label: "Large" },
        ],
      },
    ])
  })

  it("hides the only size's made-up name and offers nothing", () => {
    const found = facts(line(), { items: [cup("small", "Standard")] })!
    expect(found.title).toBe("Americano")
    expect(found.details).toBeUndefined()
    expect(found.choices).toBeUndefined()
  })

  it("keeps a pack or a discounted line on its own item", () => {
    expect(facts(line({ pack_version_id: "box" }))?.choices).toBeUndefined()
    expect(facts(line({ discount_amount: "1.00" }))?.choices).toBeUndefined()
  })

  it("never offers a device with its own number as a size", () => {
    const boxed = cup("boxed", "Boxed", { tracking_mode: "serialized" })
    const bar = cup("small", "Small", { tracking_mode: "quantity" })
    expect(facts(line(), { items: [bar, boxed] })?.choices).toBeUndefined()
  })

  it("says where a line is only while the kitchen has it as it stands", () => {
    const status = { tone: "warning", text: "In the kitchen" }
    expect(facts(line(), { sent: [line()], status: "sent" })?.status).toEqual(
      status
    )
    expect(
      facts(line({ quantity: "2" }), { sent: [line()], status: "sent" })?.status
    ).toBeUndefined()
    expect(
      facts(line({ note: "Extra hot" }), { sent: [line()], status: "ready" })
        ?.status
    ).toBeUndefined()
    expect(facts(line(), { sent: [line()], status: "ready" })?.status).toEqual({
      tone: "success",
      text: "Ready",
    })
    expect(
      facts(line(), { sent: [line()], status: "served" })?.status
    ).toBeUndefined()
  })

  it("warns when the line takes the last in stock", () => {
    const stocked = [
      cup("small", "Small", { stock_mode: "counted", on_hand: "2" }),
    ]
    expect(facts(line(), { items: stocked })?.status).toBeUndefined()
    expect(
      facts(line({ quantity: "2" }), { items: stocked })?.status?.text
    ).toBe("Last 2")
  })

  it("knows nothing of an item missing from the till's list", () => {
    expect(facts(line({ variant_id: "gone" }))).toBeNull()
  })
})

describe("stayLineFacts", () => {
  const stay = {
    room_label: "101",
    arrives_on: "2026-12-11",
    departs_on: "2026-12-13",
  } as Stay

  it("reads a guest's nights as their room", () => {
    const nights = line({
      key: "stay-nights",
      label: "Standard room",
      quantity: "2",
    })
    const found = stayLineFacts(nights, stay, () => {})!
    expect(found.title).toBe("Room 101")
    expect(found.details).toEqual(["Standard room", "2 nights"])
    expect(stayLineFacts(line(), stay, () => {})).toBeNull()
  })

  it("shows the dates in few words", () => {
    expect(stayDates(stay)).toMatch(/^11\s?–\s?13 Dec$/)
  })
})
