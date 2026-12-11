import { render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { describe, expect, it, vi } from "vite-plus/test"

import { SellCartHeader } from "./sell-cart-header"
import { cartHeaderSubtitle, cartHeaderTitle } from "./sell-cart-title"

describe("cart header text", () => {
  it("names a table-service cart by its table, takeaway or delivery app", () => {
    const base = { tableService: true, tableLabel: "", customerName: "Maya" }
    expect(cartHeaderTitle({ ...base, orderType: "dine_in" })).toBe("Dine in")
    expect(
      cartHeaderTitle({ ...base, orderType: "dine_in", tableLabel: "4" })
    ).toBe("Table 4")
    expect(cartHeaderTitle({ ...base, orderType: "takeaway" })).toBe("Takeaway")
    expect(cartHeaderTitle({ ...base, orderType: "delivery" })).toBe("Delivery")
    expect(
      cartHeaderTitle({
        ...base,
        orderType: "delivery",
        channelName: "Talabat",
      })
    ).toBe("Talabat")
  })

  it("names another shop's cart by its customer", () => {
    const base = { tableService: false, orderType: "" as const, tableLabel: "" }
    expect(cartHeaderTitle({ ...base, customerName: "Maya" })).toBe("Maya")
    expect(cartHeaderTitle(base)).toBe("Walk-in customer")
  })

  it("adds the guests, the order number and the customer", () => {
    expect(
      cartHeaderSubtitle({
        tableService: true,
        tableLabel: "4",
        orderType: "dine_in",
        guests: "4",
        orderNumber: 12,
        itemCount: 3,
        customerName: "Maya",
        titleIsCustomer: false,
      })
    ).toBe("Dine in · 4 guests · Order 12 · Maya")
    expect(
      cartHeaderSubtitle({
        tableService: true,
        tableLabel: "",
        orderType: "takeaway",
        guests: "",
        orderNumber: 27,
        itemCount: 1,
        titleIsCustomer: false,
      })
    ).toBe("Order 27")
    expect(
      cartHeaderSubtitle({
        tableService: false,
        tableLabel: "",
        orderType: "",
        guests: "",
        orderNumber: null,
        itemCount: 3,
        customerName: "Maya",
        titleIsCustomer: true,
      })
    ).toBe("3 items")
  })
})

describe("SellCartHeader", () => {
  function renderHeader(overrides: { canReprint?: boolean } = {}) {
    const onDiscard = vi.fn()
    const onReprint = vi.fn()
    render(
      <SellCartHeader
        title="Table 4"
        subtitle="Dine in"
        options={<p>Order choices</p>}
        optionsDisabled={false}
        canReprint={overrides.canReprint ?? false}
        onReprint={onReprint}
        onDiscard={onDiscard}
        discardDisabled={false}
      />
    )
    return { onDiscard, onReprint }
  }

  it("keeps open choices open while the sale saves", async () => {
    const user = userEvent.setup()
    const header = (saving: boolean) => (
      <SellCartHeader
        title="Table 4"
        subtitle="Dine in"
        options={<p>Order choices</p>}
        optionsDisabled={saving}
        canReprint={false}
        onReprint={() => {}}
        onDiscard={() => {}}
        discardDisabled={saving}
      />
    )
    const { rerender } = render(header(false))
    await user.click(screen.getByRole("button", { name: "Change Table 4" }))
    expect(await screen.findByText("Order choices")).toBeInTheDocument()
    rerender(header(true))
    expect(screen.getByText("Order choices")).toBeInTheDocument()
  })

  it("opens the choices from the title and keeps the title as the heading", async () => {
    const user = userEvent.setup()
    renderHeader()
    expect(screen.getByRole("heading", { level: 2 })).toHaveAttribute(
      "id",
      "sale-cart-heading"
    )
    await user.click(screen.getByRole("button", { name: "Change Table 4" }))
    expect(await screen.findByText("Order choices")).toBeInTheDocument()
  })

  it("discards from the actions menu, and reprints only after a send", async () => {
    const user = userEvent.setup()
    const { onDiscard } = renderHeader()
    await user.click(screen.getByRole("button", { name: "Cart actions" }))
    expect(
      screen.queryByRole("menuitem", { name: "Reprint ticket" })
    ).not.toBeInTheDocument()
    await user.click(await screen.findByRole("menuitem", { name: "Discard" }))
    expect(onDiscard).toHaveBeenCalledOnce()
  })

  it("offers Reprint ticket once the order went to the kitchen", async () => {
    const user = userEvent.setup()
    const { onReprint } = renderHeader({ canReprint: true })
    await user.click(screen.getByRole("button", { name: "Cart actions" }))
    await user.click(
      await screen.findByRole("menuitem", { name: "Reprint ticket" })
    )
    expect(onReprint).toHaveBeenCalledOnce()
  })
})
