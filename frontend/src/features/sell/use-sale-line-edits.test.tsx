import { act, renderHook } from "@testing-library/react"
import { useRef, useState } from "react"
import { beforeEach, describe, expect, it, vi } from "vite-plus/test"

import { resolvePrice } from "@/lib/api"
import type { SellVariant } from "@/lib/types"

import type { CartLine } from "./sell-cart"
import { useSaleLineEdits } from "./use-sale-line-edits"

vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api")>()),
  resolvePrice: vi.fn(),
}))

const size = (id: string, more: Partial<SellVariant> = {}) =>
  ({
    id,
    sku: `SKU-${id}`,
    product_id: "americano",
    product_name: "Americano",
    name: id,
    base_unit_symbol: "ea",
    ...more,
  }) as unknown as SellVariant

const items = [size("small"), size("large"), size("gone", { sold_out: true })]

const oat = {
  group_id: "milk",
  choice_id: "oat",
  group: "Milk",
  name: "Oat",
  price: "3.00",
}

const line = (more: object = {}) =>
  ({
    key: "a",
    kind: "accessory",
    variant_id: "small",
    label: "Americano small",
    quantity: "2",
    unit_price: "12.00",
    base_unit_symbol: "ea",
    price_overridden: false,
    price_needs_confirmation: false,
    ...more,
  }) as unknown as CartLine

const base = (price: string | null) => ({
  price,
  source_type: "base" as const,
  source_label: "Base",
  price_group_id: null,
})

const customerChanges = { current: 0 }

function edits(start: CartLine[]) {
  return renderHook(() => {
    const [lines, setLines] = useState(start)
    const committedLines = useRef(lines)
    committedLines.current = lines
    const { changeLineItem, saveAccessoryEdit } = useSaleLineEdits({
      lines,
      setLines,
      itemEntryRef: useRef(null),
      invalidNotes: useRef(new Set<string>()),
      partyId: "",
      canOverridePrice: true,
      committedLines,
      customerChangeSequence: customerChanges,
      itemsById: new Map(items.map((item) => [item.id, item])),
      itemTitles: new Map(items.map(({ id }) => [id, `Americano ${id}`])),
    })
    return { lines, changeLineItem, saveAccessoryEdit }
  })
}

async function change(start: CartLine[], to = "large") {
  const { result } = edits(start)
  let message: string | null = null
  await act(async () => {
    message = await result.current.changeLineItem("a", to)
  })
  return { message, lines: result.current.lines }
}

beforeEach(() => {
  customerChanges.current = 0
  vi.mocked(resolvePrice).mockReset()
  vi.mocked(resolvePrice).mockResolvedValue(base("18.00"))
})

describe("changeLineItem", () => {
  it("takes the new size's saved price and keeps the rest", async () => {
    const { message, lines } = await change([
      line({ options: [oat], note: "Extra hot", unit_price: "9.00" }),
    ])
    expect(message).toBeNull()
    expect(lines).toEqual([
      expect.objectContaining({
        key: "a",
        variant_id: "large",
        label: "Americano large",
        item_code: "SKU-large",
        quantity: "2",
        unit_price: "21.00",
        price_overridden: false,
        note: "Extra hot",
        options: [oat],
      }),
    ])
  })

  it("joins the line that already sells the size", async () => {
    const { message, lines } = await change([
      line(),
      line({ key: "b", variant_id: "large", unit_price: "18.00" }),
    ])
    expect(message).toBeNull()
    expect(lines).toHaveLength(1)
    expect(lines[0]).toMatchObject({ key: "b", quantity: "4" })
  })

  it("never loses a note by joining", async () => {
    const start = [
      line({ note: "Extra hot" }),
      line({ key: "b", variant_id: "large", unit_price: "18.00" }),
    ]
    const { message, lines } = await change(start)
    expect(message).toMatch(/already in the cart/)
    expect(lines).toEqual(start)
  })

  it.each([
    ["a sold-out size", line(), "gone"],
    ["a pack", line({ pack_version_id: "box" }), "large"],
    ["a discounted line", line({ discount_amount: "1.00" }), "large"],
  ])("refuses %s without reading a price", async (_, start, to) => {
    const { message, lines } = await change([start], to)
    expect(message).toBeTruthy()
    expect(lines).toEqual([start])
    expect(resolvePrice).not.toHaveBeenCalled()
  })

  it("never gives the new size the old size's price", async () => {
    let small: (price: ReturnType<typeof base>) => void = () => {}
    vi.mocked(resolvePrice).mockImplementation((_kind, id) =>
      id === "small"
        ? new Promise((resolve) => (small = resolve))
        : Promise.resolve(base("18.00"))
    )
    const { result } = edits([line()])
    let late: Promise<string | null> = Promise.resolve(null)
    act(() => {
      late = result.current.saveAccessoryEdit("a", "3", "12.00")
    })
    await act(async () => {
      await result.current.changeLineItem("a", "large")
    })
    await act(async () => {
      small(base("12.00"))
      await late
    })
    expect(await late).toMatch(/item changed/)
    expect(result.current.lines[0]).toMatchObject({
      variant_id: "large",
      unit_price: "18.00",
      quantity: "2",
    })
  })

  it("leaves the line alone when there is no price to take", async () => {
    vi.mocked(resolvePrice).mockResolvedValue(base(null))
    expect((await change([line()])).lines).toEqual([line()])
    vi.mocked(resolvePrice).mockRejectedValue(new Error("offline"))
    const { message, lines } = await change([line()])
    expect(message).toBe("Could not read the price. Try again.")
    expect(lines).toEqual([line()])
  })

  it("drops a price read for the customer before", async () => {
    vi.mocked(resolvePrice).mockImplementation(async () => {
      customerChanges.current += 1
      return base("18.00")
    })
    const { message, lines } = await change([line()])
    expect(message).toBe("The sale changed. Choose again.")
    expect(lines).toEqual([line()])
  })
})
