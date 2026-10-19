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

describe("SellCart line editing", () => {
  it("commits accessory quantity edits with exact precision, including measured fractions", async () => {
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
      await user.click(screen.getByRole("button", { name: "Edit CASE Case" }))
      const quantity = screen.getByLabelText("Quantity for CASE Case")
      await user.clear(quantity)
      await user.type(quantity, entered)
      await user.click(screen.getByRole("button", { name: "Save changes" }))
      await waitFor(() =>
        expect(save).toHaveBeenCalledWith("line-1", entered, "20.00")
      )
      unmount()
    }
  })

  it("blocks invalid and fractional whole-unit quantities without saving", async () => {
    const save = vi.fn(async () => null)
    render(<Harness onSaveAccessory={save} />)
    const user = userEvent.setup()
    await user.click(screen.getByRole("button", { name: "Edit CASE Case" }))
    const quantity = screen.getByLabelText("Quantity for CASE Case")
    await user.clear(quantity)
    await user.type(quantity, "1.5")
    await user.click(screen.getByRole("button", { name: "Save changes" }))
    expect(
      await screen.findByText("Whole-unit stock needs an integer quantity")
    ).toBeInTheDocument()
    expect(save).not.toHaveBeenCalled()
    await user.clear(quantity)
    await user.type(quantity, "0")
    await user.click(screen.getByRole("button", { name: "Save changes" }))
    expect(
      await screen.findByText("Enter a positive quantity with up to 4 decimals")
    ).toBeInTheDocument()
    expect(save).not.toHaveBeenCalled()
  })

  it("blocks invalid prices and surfaces server role rejections", async () => {
    const save = vi.fn(
      async () => "Only an owner or accountant can override a saved price"
    )
    render(<Harness onSaveAccessory={save} />)
    const user = userEvent.setup()
    await user.click(screen.getByRole("button", { name: "Edit CASE Case" }))
    const price = screen.getByLabelText("Unit price for CASE Case")
    await user.clear(price)
    await user.type(price, "abc")
    await user.click(screen.getByRole("button", { name: "Save changes" }))
    expect(
      await screen.findByText(
        "Enter a QAR price with no more than 2 decimal places"
      )
    ).toBeInTheDocument()
    expect(save).not.toHaveBeenCalled()
    await user.clear(price)
    await user.type(price, "25")
    await user.click(screen.getByRole("button", { name: "Save changes" }))
    expect(
      await screen.findByText(
        "Only an owner or accountant can override a saved price"
      )
    ).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "Save changes" })
    ).toBeInTheDocument()
  })

  it("keeps pack identity visible while editing and passes whole and fractional pack quantities through", async () => {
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
      await user.click(screen.getByRole("button", { name: "Edit CASE Case" }))
      expect(screen.getByText(/The unit stays box/)).toBeInTheDocument()
      const quantity = screen.getByLabelText("Quantity for CASE Case")
      await user.clear(quantity)
      await user.type(quantity, entered)
      await user.click(screen.getByRole("button", { name: "Save changes" }))
      await waitFor(() =>
        expect(save).toHaveBeenCalledWith("line-1", entered, "20.00")
      )
      unmount()
    }
  })

  it("disables editing while locked, locks the form during a pending save and reports it to the enclosing lock", async () => {
    const { unmount } = render(<Harness locked />)
    expect(
      screen.getByRole("button", { name: "Edit CASE Case" })
    ).toBeDisabled()
    expect(
      screen.getByRole("button", { name: "Remove CASE Case" })
    ).toBeDisabled()
    unmount()

    const pendingStates: boolean[] = []
    let release!: (value: string | null) => void
    const save = vi.fn(
      () =>
        new Promise<string | null>((resolve) => {
          release = resolve
        })
    )
    render(
      <Harness
        onSaveAccessory={save}
        onEditPendingChange={(pending) => {
          pendingStates.push(pending)
        }}
      />
    )
    const user = userEvent.setup()
    await user.click(screen.getByRole("button", { name: "Edit CASE Case" }))
    await user.click(screen.getByRole("button", { name: "Save changes" }))
    const saving = await screen.findByRole("button", { name: "Saving…" })
    expect(saving).toBeDisabled()
    expect(screen.getByRole("button", { name: "Cancel" })).toBeDisabled()
    await user.click(saving)
    expect(save).toHaveBeenCalledTimes(1)
    await waitFor(() => expect(pendingStates).toEqual([true]))
    release(null)
    await waitFor(() =>
      expect(screen.queryByLabelText("Quantity for CASE Case")).toBeNull()
    )
    await waitFor(() => expect(pendingStates).toEqual([true, false]))
  })

  it("keeps the original line on cancel and manages editor focus, retrying after the enclosing lock clears", async () => {
    let release!: (value: string | null) => void
    const save = vi
      .fn<() => Promise<string | null>>()
      .mockResolvedValueOnce(null)
      .mockImplementationOnce(
        () =>
          new Promise<string | null>((resolve) => {
            release = resolve
          })
      )
    const { rerender } = render(
      <Harness onSaveAccessory={save} locked={false} />
    )
    const user = userEvent.setup()
    await user.click(screen.getByRole("button", { name: "Edit CASE Case" }))
    const quantity = screen.getByLabelText("Quantity for CASE Case")
    await waitFor(() => expect(quantity).toHaveFocus())
    await user.clear(quantity)
    await user.type(quantity, "3")
    await user.click(screen.getByRole("button", { name: "Cancel" }))
    expect(save).not.toHaveBeenCalled()
    expect(screen.queryByLabelText("Quantity for CASE Case")).toBeNull()
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Edit CASE Case" })
      ).toHaveFocus()
    )
    await user.click(screen.getByRole("button", { name: "Edit CASE Case" }))
    expect(screen.getByLabelText("Quantity for CASE Case")).toHaveValue("1")
    await waitFor(() =>
      expect(screen.getByLabelText("Quantity for CASE Case")).toHaveFocus()
    )
    await user.click(screen.getByRole("button", { name: "Save changes" }))
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Edit CASE Case" })
      ).toHaveFocus()
    )

    await user.click(screen.getByRole("button", { name: "Edit CASE Case" }))
    await user.click(screen.getByRole("button", { name: "Save changes" }))
    await screen.findByRole("button", { name: "Saving…" })
    rerender(<Harness onSaveAccessory={save} locked />)
    release(null)
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Edit CASE Case" })
      ).toBeDisabled()
    )
    expect(
      screen.getByRole("button", { name: "Edit CASE Case" })
    ).not.toHaveFocus()
    rerender(<Harness onSaveAccessory={save} locked={false} />)
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Edit CASE Case" })
      ).toHaveFocus()
    )
  })
})
