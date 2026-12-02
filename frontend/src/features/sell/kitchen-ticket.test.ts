import { afterEach, describe, expect, it, vi } from "vite-plus/test"

import { hasCardNumberRun, tableTitle } from "./kitchen-note"
import {
  kitchenChangeText,
  kitchenTicketChanges,
  printKitchenTicket,
} from "./kitchen-ticket"
import type { CartLine } from "./sell-cart"

const price = {
  price: "10.00",
  source_type: "base" as const,
  source_label: "Base",
  price_group_id: null,
}
function item(key: string, label: string, quantity: string, note?: string) {
  return {
    key,
    kind: "accessory",
    variant_id: key,
    label,
    quantity,
    base_unit_symbol: null,
    stock_precision_class: "whole",
    unit_price: "10.00",
    price_source: price,
    price_overridden: false,
    price_needs_confirmation: false,
    ...(note ? { note } : {}),
  } satisfies CartLine
}
function service(key: string, label: string, note?: string): CartLine {
  return {
    key,
    kind: "service",
    service_id: key,
    label,
    unit_price: "5.00",
    price_source: price,
    price_overridden: false,
    price_needs_confirmation: false,
    ...(note ? { note } : {}),
  }
}

describe("kitchen ticket changes", () => {
  it("sends every line of a new order with its note", () => {
    const changes = kitchenTicketChanges(
      [],
      [item("a", "Burger", "2", " No onions "), service("b", "Corkage")]
    )
    expect(changes).toEqual([
      expect.objectContaining({
        label: "Burger",
        quantity: 2,
        note: "No onions",
        added: true,
      }),
      expect.objectContaining({ label: "Corkage", quantity: 1, added: true }),
    ])
    expect(changes.map(kitchenChangeText)).toEqual(["2 ×", "1 ×"])
  })

  it("sends only what changed since the order was last saved", () => {
    const sent = [
      item("a", "Burger", "2"),
      item("b", "Fries", "1"),
      item("c", "Soup", "2"),
      item("d", "Tea", "1", "Sugar"),
    ]
    const now = [
      item("a", "Burger", "3"),
      item("b", "Fries", "1"),
      item("c", "Soup", "1"),
      item("d", "Tea", "1", "No sugar"),
      item("e", "Juice", "1"),
    ]
    const changes = kitchenTicketChanges(sent, now)
    expect(
      changes.map((change) => [change.label, kitchenChangeText(change)])
    ).toEqual([
      ["Burger", "+1 more"],
      ["Soup", "Cancel 1"],
      ["Tea", "Note changed"],
      ["Juice", "1 ×"],
    ])
    expect(kitchenTicketChanges(sent, [now[1]!])).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ label: "Burger", quantity: -2 }),
        expect.objectContaining({ label: "Soup", quantity: -2 }),
        expect.objectContaining({ label: "Tea", quantity: -1 }),
      ])
    )
    expect(kitchenTicketChanges(sent, sent)).toEqual([])
  })

  it("gives a changed note its own entry for the whole line", () => {
    const raised = kitchenTicketChanges(
      [item("a", "Tea", "2", "Sugar")],
      [item("a", "Tea", "3", "No sugar")]
    )
    expect(
      raised.map((change) => [kitchenChangeText(change), change.note])
    ).toEqual([
      ["+1 more", ""],
      ["Note changed", "No sugar"],
    ])
    const lowered = kitchenTicketChanges(
      [item("a", "Tea", "2", "Sugar")],
      [item("a", "Tea", "1")]
    )
    expect(
      lowered.map((change) => [kitchenChangeText(change), change.note])
    ).toEqual([
      ["Cancel 1", "Sugar"],
      ["Note changed", "No note"],
    ])
  })

  it("keeps measured quantities exact", () => {
    const [change] = kitchenTicketChanges(
      [item("a", "Rice", "0.2")],
      [item("a", "Rice", "0.5")]
    )
    expect(change?.quantity).toBe(0.3)
    expect(kitchenChangeText(change!)).toBe("+0.3 more")
  })
})

describe("kitchen notes", () => {
  it("refuses card-number runs like the API", () => {
    expect(hasCardNumberRun("4111 1111 1111 1111")).toBe(true)
    expect(hasCardNumberRun("4111-1111-1111-1111 please")).toBe(true)
    expect(hasCardNumberRun("No onions, table 12")).toBe(false)
    expect(hasCardNumberRun("Call 5555 1234")).toBe(false)
  })

  it("names a table once", () => {
    expect(tableTitle(" 4 ")).toBe("Table 4")
    expect(tableTitle("Table 4")).toBe("Table 4")
    expect(tableTitle("table 7")).toBe("table 7")
    expect(tableTitle("Patio 2")).toBe("Table Patio 2")
    expect(tableTitle("")).toBe("")
  })
})

describe("printing a kitchen ticket", () => {
  afterEach(() => {
    vi.restoreAllMocks()
    document.body.innerHTML = ""
    document.head.innerHTML = ""
  })

  it("prints staff text as text and cleans up after printing", async () => {
    const print = vi.spyOn(window, "print").mockImplementation(() => {})
    await printKitchenTicket({
      changes: kitchenTicketChanges(
        [],
        [item("a", "<img src=x onerror=alert(1)>", "1", "<b>hot</b>")]
      ),
      tableLabel: "4",
      orderType: "dine_in",
      printedAt: new Date("2026-12-02T18:30:00Z"),
    })
    expect(print).toHaveBeenCalledTimes(1)
    const root = document.querySelector(".kitchen-ticket-root")
    expect(root?.querySelector("img")).toBeNull()
    expect(root?.querySelector("b")).toBeNull()
    expect(root?.textContent).toContain("Table 4 · Dine in")
    expect(root?.textContent).toContain("<img src=x onerror=alert(1)>")
    expect(document.getElementById("kitchen-ticket-page")?.textContent).toMatch(
      /@page \{ size: 80mm \d+mm; margin: 4mm; \}/
    )
    window.dispatchEvent(new Event("afterprint"))
    expect(document.querySelector(".kitchen-ticket-root")).toBeNull()
    expect(document.getElementById("kitchen-ticket-page")).toBeNull()
  })

  it("cleans up when leaving print mode or printing again", async () => {
    vi.spyOn(window, "print").mockImplementation(() => {})
    let onChange: ((event: MediaQueryListEvent) => void) | undefined
    vi.spyOn(window, "matchMedia").mockImplementation(
      (query: string) =>
        ({
          matches: false,
          media: query,
          addEventListener: (
            _type: string,
            listener: (event: MediaQueryListEvent) => void
          ) => {
            onChange = listener
          },
          removeEventListener: () => {
            onChange = undefined
          },
        }) as unknown as MediaQueryList
    )
    const changes = kitchenTicketChanges([], [item("a", "Burger", "1")])
    await printKitchenTicket({ changes, tableLabel: "Table 4" })
    expect(
      document.querySelector(".kitchen-ticket-root")?.textContent
    ).toContain("Table 4")
    expect(
      document.querySelector(".kitchen-ticket-root")?.textContent
    ).not.toContain("Table Table")
    onChange?.({ matches: false } as MediaQueryListEvent)
    expect(document.querySelector(".kitchen-ticket-root")).toBeNull()
    expect(document.getElementById("kitchen-ticket-page")).toBeNull()

    await printKitchenTicket({ changes, title: "First" })
    await printKitchenTicket({ changes, title: "Second" })
    const roots = document.querySelectorAll(".kitchen-ticket-root")
    expect(roots).toHaveLength(1)
    expect(roots[0]?.textContent).toContain("Second")
    expect(document.querySelectorAll("#kitchen-ticket-page")).toHaveLength(1)
  })

  it("prints nothing when nothing changed", async () => {
    const print = vi.spyOn(window, "print").mockImplementation(() => {})
    await printKitchenTicket({ changes: [] })
    expect(print).not.toHaveBeenCalled()
  })
})
