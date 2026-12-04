import { useState } from "react"
import { render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { describe, expect, it, vi } from "vite-plus/test"

import { multiplyMoneyByQuantity } from "@/lib/money"
import { SellCart, type CartLine } from "./sell-cart"

const basePrice = {
  price: "20.00",
  source_type: "base" as const,
  source_label: "Base selling price",
  price_group_id: null,
}

function accessoryLine(
  overrides: Partial<Extract<CartLine, { kind: "accessory" }>> = {}
): CartLine {
  return {
    key: "line-1",
    kind: "accessory",
    variant_id: "v-1",
    label: "CASE Case",
    quantity: "1",
    base_unit_symbol: "ea",
    stock_precision_class: "whole",
    unit_price: "20.00",
    price_source: basePrice,
    price_overridden: false,
    price_needs_confirmation: false,
    ...overrides,
  }
}

function amount(line: CartLine): string | null {
  try {
    return line.kind === "accessory"
      ? multiplyMoneyByQuantity(line.unit_price, line.quantity)
      : line.unit_price
  } catch {
    return null
  }
}

function Harness({
  initial = [accessoryLine()],
  locked = false,
  onSaveAccessory,
  onEditPendingChange,
}: {
  initial?: CartLine[]
  locked?: boolean
  onSaveAccessory?: (
    key: string,
    quantity: string,
    unitPrice: string
  ) => Promise<string | null>
  onEditPendingChange?: (pending: boolean) => void
}) {
  const [lines, setLines] = useState<CartLine[]>(initial)
  return (
    <SellCart
      lines={lines}
      lineAmount={amount}
      onRemove={(key) =>
        setLines((current) => current.filter((line) => line.key !== key))
      }
      onConfirm={(key) =>
        setLines((current) =>
          current.map((line) =>
            line.key === key
              ? { ...line, price_needs_confirmation: false }
              : line
          )
        )
      }
      onSaveAccessory={
        onSaveAccessory ??
        (async (key, quantity, unitPrice) => {
          setLines((current) =>
            current.map((line) =>
              line.key === key && line.kind === "accessory"
                ? { ...line, quantity, unit_price: unitPrice }
                : line
            )
          )
          return null
        })
      }
      onSaveService={async () => null}
      onSaveDevice={async () => null}
      locked={locked}
      onEditPendingChange={onEditPendingChange}
    />
  )
}

const deviceLine: CartLine = {
  key: "line-2",
  kind: "device",
  device_id: "d-1",
  identifier: "990000000000028",
  label: "iPhone 15",
  unit_price: "3000.00",
  variant_id: "v-2",
  price_source: basePrice,
  price_overridden: false,
  price_needs_confirmation: false,
}

describe("SellCart line thumbnail", () => {
  it("shows the item's photo, else the icon of its kind", () => {
    const { container } = render(
      <SellCart
        lines={[
          accessoryLine(),
          accessoryLine({ key: "line-2", variant_id: "v-2", label: "Cable" }),
        ]}
        lineAmount={amount}
        onRemove={() => {}}
        onConfirm={() => {}}
        onSaveAccessory={async () => null}
        onSaveService={async () => null}
        onSaveDevice={async () => null}
        images={new Map([["v-1", "img-1"]])}
      />
    )
    const pictures = container.querySelectorAll("li img")
    expect(pictures).toHaveLength(1)
    expect(pictures[0].getAttribute("src")).toContain("v-1")
    expect(pictures[0].getAttribute("src")).toContain("img-1")
    expect(container.querySelectorAll("li svg").length).toBeGreaterThan(0)
  })
})

describe("SellCart line editing", () => {
  it("edits quantity and price in the line itself, with no edit button", async () => {
    render(<Harness initial={[accessoryLine(), deviceLine]} />)
    expect(screen.queryByRole("button", { name: /^Edit / })).toBeNull()
    expect(screen.getByLabelText("Quantity for CASE Case")).toHaveValue("1")
    expect(screen.getByLabelText("Unit price for CASE Case")).toHaveValue(
      "20.00"
    )
    // Devices sell one at a time: price only.
    expect(screen.queryByLabelText("Quantity for iPhone 15")).toBeNull()
    expect(screen.getByLabelText("Unit price for iPhone 15")).toHaveValue(
      "3000.00"
    )
  })

  it("saves a typed quantity on Enter with exact precision, including measured fractions", async () => {
    for (const [precision, entered] of [
      ["whole", "2.0000"],
      ["measured", "1.5000"],
    ] as const) {
      const save = vi.fn(async () => null)
      const { unmount } = render(
        <Harness
          initial={[accessoryLine({ stock_precision_class: precision })]}
          onSaveAccessory={save}
        />
      )
      const user = userEvent.setup()
      const quantity = screen.getByLabelText("Quantity for CASE Case")
      await user.clear(quantity)
      await user.type(quantity, `${entered}{Enter}`)
      await waitFor(() =>
        expect(save).toHaveBeenCalledWith("line-1", entered, "20.00")
      )
      unmount()
    }
  })

  it("steps the quantity with the buttons and arrow keys, saving once after the steps", async () => {
    const save = vi.fn(async () => null)
    render(<Harness onSaveAccessory={save} />)
    const user = userEvent.setup()
    expect(
      screen.getByRole("button", { name: "Decrease quantity for CASE Case" })
    ).toBeDisabled()
    await user.click(
      screen.getByRole("button", { name: "Increase quantity for CASE Case" })
    )
    await user.click(
      screen.getByRole("button", { name: "Increase quantity for CASE Case" })
    )
    expect(screen.getByLabelText("Quantity for CASE Case")).toHaveValue("3")
    await waitFor(() =>
      expect(save).toHaveBeenCalledWith("line-1", "3", "20.00")
    )
    expect(save).toHaveBeenCalledTimes(1)

    await user.type(
      screen.getByLabelText("Quantity for CASE Case"),
      "{ArrowDown}"
    )
    expect(screen.getByLabelText("Quantity for CASE Case")).toHaveValue("2")
    await waitFor(() =>
      expect(save).toHaveBeenLastCalledWith("line-1", "2", "20.00")
    )
  })

  it("blocks invalid and fractional whole-unit quantities on leave, and Escape puts the saved value back", async () => {
    const save = vi.fn(async () => null)
    render(<Harness onSaveAccessory={save} />)
    const user = userEvent.setup()
    const quantity = screen.getByLabelText("Quantity for CASE Case")
    await user.clear(quantity)
    await user.type(quantity, "1.5")
    await user.tab()
    expect(
      await screen.findByText("Whole-unit stock needs an integer quantity")
    ).toBeInTheDocument()
    expect(quantity).toHaveAttribute("aria-invalid", "true")
    expect(quantity).toHaveValue("1.5")
    await user.clear(quantity)
    await user.type(quantity, "0{Enter}")
    expect(
      await screen.findByText("Enter a positive quantity with up to 4 decimals")
    ).toBeInTheDocument()
    expect(save).not.toHaveBeenCalled()

    await user.keyboard("{Escape}")
    expect(quantity).toHaveValue("1")
    expect(
      screen.queryByText("Enter a positive quantity with up to 4 decimals")
    ).toBeNull()
  })

  it("blocks invalid prices and shows server rejections under the line", async () => {
    const save = vi.fn(
      async () => "Only an owner or accountant can override a saved price"
    )
    render(<Harness onSaveAccessory={save} />)
    const user = userEvent.setup()
    const price = screen.getByLabelText("Unit price for CASE Case")
    await user.clear(price)
    await user.type(price, "abc{Enter}")
    expect(
      await screen.findByText("Enter a QAR price with up to 2 decimals")
    ).toBeInTheDocument()
    expect(save).not.toHaveBeenCalled()
    await user.clear(price)
    await user.type(price, "25{Enter}")
    expect(
      await screen.findByText(
        "Only an owner or accountant can override a saved price"
      )
    ).toBeInTheDocument()
    // The typed price stays to fix or Escape.
    expect(price).toHaveValue("25")
  })

  it("keeps pack identity visible and passes whole and fractional pack quantities through", async () => {
    for (const [initialQuantity, stock, entered] of [
      ["2", "24.0000", "3"],
      ["1", "12.0000", "0.5"],
    ] as const) {
      const save = vi.fn(async () => null)
      const { unmount } = render(
        <Harness
          initial={[
            accessoryLine({
              quantity: initialQuantity,
              pack_version_id: "box-12",
              transaction_unit_symbol: "box",
              conversion: {
                pack_version_id: "box-12",
                transaction_quantity: `${initialQuantity}.0000`,
                stock_quantity: stock,
                stock_precision_class: "whole",
              },
            }),
          ]}
          onSaveAccessory={save}
        />
      )
      const user = userEvent.setup()
      expect(
        screen.getByText(`${initialQuantity}.0000 box → ${stock} ea`)
      ).toBeInTheDocument()
      expect(screen.getByText(/The unit stays box/)).toBeInTheDocument()
      const quantity = screen.getByLabelText("Quantity for CASE Case")
      await user.clear(quantity)
      await user.type(quantity, `${entered}{Enter}`)
      await waitFor(() =>
        expect(save).toHaveBeenCalledWith("line-1", entered, "20.00")
      )
      unmount()
    }
  })

  it("disables the fields while locked, and keeps them and the focus through the line's own save", async () => {
    const { unmount } = render(<Harness locked />)
    expect(screen.getByLabelText("Quantity for CASE Case")).toBeDisabled()
    expect(screen.getByLabelText("Unit price for CASE Case")).toBeDisabled()
    expect(
      screen.getByRole("button", { name: "Remove CASE Case" })
    ).toBeDisabled()
    unmount()

    const pendingStates: boolean[] = []
    const releases: Array<(value: string | null) => void> = []
    const save = vi.fn(
      () =>
        new Promise<string | null>((resolve) => {
          releases.push(resolve)
        })
    )
    function LockingHarness() {
      // The workspace locks the cart while a line saves, as checkout does.
      const [pending, setPending] = useState(false)
      return (
        <Harness
          locked={pending}
          onSaveAccessory={save}
          onEditPendingChange={(next) => {
            pendingStates.push(next)
            setPending(next)
          }}
        />
      )
    }
    render(<LockingHarness />)
    const user = userEvent.setup()
    const quantity = screen.getByLabelText("Quantity for CASE Case")
    await user.clear(quantity)
    await user.type(quantity, "2{Enter}")
    await waitFor(() => expect(pendingStates).toEqual([true]))
    expect(quantity).toBeEnabled()
    expect(quantity).toHaveFocus()
    expect(
      screen.getByRole("button", { name: "Remove CASE Case" })
    ).toBeDisabled()

    // A change made while the first saves goes next, not lost.
    await user.clear(quantity)
    await user.type(quantity, "4{Enter}")
    expect(save).toHaveBeenCalledTimes(1)
    releases[0]!(null)
    await waitFor(() => expect(save).toHaveBeenCalledTimes(2))
    expect(save).toHaveBeenLastCalledWith("line-1", "4", "20.00")
    releases[1]!(null)
    await waitFor(() => expect(pendingStates.at(-1)).toBe(false))
    expect(
      screen.getByRole("button", { name: "Remove CASE Case" })
    ).toBeEnabled()
  })
})
