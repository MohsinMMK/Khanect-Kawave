import { useState } from "react"
import { act, render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { describe, expect, it, vi } from "vite-plus/test"

import { multiplyMoneyByQuantity } from "@/lib/money"
import type { CartLineFacts } from "./cart-line-facts"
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

type User = ReturnType<typeof userEvent.setup>

/** The way a person opens a line: tap its top row. */
async function openLine(user: User, label: string) {
  const toggle = screen.getByRole("button", {
    name: new RegExp(`^${label}`),
    expanded: false,
  })
  await user.click(toggle)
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
      await openLine(user, "CASE Case")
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
    await openLine(user, "CASE Case")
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
    await openLine(user, "CASE Case")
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
    await openLine(user, "CASE Case")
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
      await openLine(user, "CASE Case")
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
    // Opening and closing a line still works while the cart is locked.
    await openLine(userEvent.setup(), "CASE Case")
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
    await openLine(user, "CASE Case")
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

const serviceLine: CartLine = {
  key: "line-3",
  kind: "service",
  service_id: "s-1",
  label: "Screen fitting",
  unit_price: "35.00",
  price_source: basePrice,
  price_overridden: false,
  price_needs_confirmation: false,
}

function renderCart(
  lines: CartLine[],
  extra: Partial<React.ComponentProps<typeof SellCart>> = {}
) {
  return render(
    <SellCart
      lines={lines}
      lineAmount={amount}
      onRemove={() => {}}
      onConfirm={() => {}}
      onSaveAccessory={async () => null}
      onSaveService={async () => null}
      onSaveDevice={async () => null}
      {...extra}
    />
  )
}

describe("SellCart line card", () => {
  it("opens one line at a time, and a toggle's name starts with the line", async () => {
    renderCart([
      accessoryLine({ quantity: "2" }),
      accessoryLine({ key: "line-9", variant_id: "v-9", label: "Cable" }),
    ])
    const user = userEvent.setup()
    const first = screen.getByRole("button", {
      name: /^CASE Case, 2, QAR 40.00/,
    })
    const second = screen.getByRole("button", { name: /^Cable, QAR 20.00/ })
    expect(first).toHaveAttribute("aria-expanded", "false")
    await user.click(first)
    expect(first).toHaveAttribute("aria-expanded", "true")
    expect(
      screen.getByRole("button", { name: "Remove CASE Case" })
    ).toBeVisible()
    await user.click(second)
    expect(first).toHaveAttribute("aria-expanded", "false")
    expect(second).toHaveAttribute("aria-expanded", "true")
    expect(
      screen.queryByRole("button", { name: "Remove CASE Case" })
    ).toBeNull()
    // The up chevron closes the line and returns focus to its top row.
    await user.click(screen.getByRole("button", { name: "Close Cable" }))
    expect(second).toHaveAttribute("aria-expanded", "false")
    expect(second).toHaveFocus()
  })

  it("opens with Enter on the top row, and Escape in a field does not close the line", async () => {
    renderCart([accessoryLine()])
    const user = userEvent.setup()
    screen.getByRole("button", { name: /^CASE Case/ }).focus()
    await user.keyboard("{Enter}")
    const toggle = screen.getByRole("button", { name: /^CASE Case/ })
    expect(toggle).toHaveAttribute("aria-expanded", "true")
    await user.type(screen.getByLabelText("Unit price for CASE Case"), "9")
    await user.keyboard("{Escape}")
    expect(toggle).toHaveAttribute("aria-expanded", "true")
    expect(screen.getByLabelText("Unit price for CASE Case")).toHaveValue(
      "20.00"
    )
  })

  it("still saves a quantity step when the line is closed right after it", async () => {
    const save = vi.fn(async () => null)
    render(<Harness onSaveAccessory={save} />)
    const user = userEvent.setup()
    await openLine(user, "CASE Case")
    await user.click(
      screen.getByRole("button", { name: "Increase quantity for CASE Case" })
    )
    await user.click(screen.getByRole("button", { name: "Close CASE Case" }))
    expect(screen.getByRole("button", { name: /^CASE Case/ })).toHaveAttribute(
      "aria-expanded",
      "false"
    )
    await waitFor(() =>
      expect(save).toHaveBeenCalledWith("line-1", "2", "20.00")
    )
  })

  it("opens a line by itself when its fields have an error", async () => {
    const save = vi.fn(async () => "Not enough stock")
    render(<Harness onSaveAccessory={save} />)
    const user = userEvent.setup()
    await openLine(user, "CASE Case")
    await user.click(
      screen.getByRole("button", { name: "Increase quantity for CASE Case" })
    )
    expect(await screen.findByText("Not enough stock")).toBeVisible()
    // Closing does not hide the problem: the line stays open.
    await user.click(screen.getByRole("button", { name: "Close CASE Case" }))
    expect(screen.getByRole("button", { name: /^CASE Case/ })).toHaveAttribute(
      "aria-expanded",
      "true"
    )
    expect(screen.getByText("Not enough stock")).toBeVisible()
  })

  it("shows the confirm button, saving and attention on a closed line", async () => {
    const confirm = vi.fn()
    renderCart(
      [
        accessoryLine({
          price_needs_confirmation: true,
          attention: "Price changed since the hold",
        }),
      ],
      { onConfirm: confirm }
    )
    const user = userEvent.setup()
    expect(screen.getByRole("button", { name: /^CASE Case/ })).toHaveAttribute(
      "aria-expanded",
      "false"
    )
    expect(screen.getByText("Price needs confirmation")).toBeVisible()
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Price changed since the hold"
    )
    await user.click(screen.getByRole("button", { name: "Confirm QAR 20.00" }))
    expect(confirm).toHaveBeenCalledWith("line-1")
  })

  it("shows the quantity badge only above one, and no quantity on devices or services", () => {
    const { container } = renderCart([
      accessoryLine({ quantity: "1" }),
      accessoryLine({
        key: "line-9",
        variant_id: "v-9",
        label: "Cable",
        quantity: "3.5000",
      }),
      deviceLine,
      serviceLine,
    ])
    const badges = container.querySelectorAll(
      '[data-slot="line-card-tile"] > span:nth-child(2)'
    )
    expect(badges).toHaveLength(1)
    expect(badges[0]).toHaveTextContent("3.5")
    expect(screen.getByRole("button", { name: /^Cable, 3.5,/ })).toBeVisible()
    expect(screen.queryByLabelText("Quantity for iPhone 15")).toBeNull()
    expect(screen.queryByLabelText("Quantity for Screen fitting")).toBeNull()
    expect(screen.getByText(/Service/)).toBeVisible()
    expect(screen.getAllByText(/990000000000028/).length).toBeGreaterThan(0)
  })

  it("shows the facts on the closed line and says when the price was changed", () => {
    const facts = new Map<string, CartLineFacts>([
      [
        "line-1",
        {
          title: "Spanish latte",
          details: ["Large", "Oat milk"],
          status: { tone: "warning", text: "In the kitchen" },
        },
      ],
    ])
    renderCart([accessoryLine({ price_overridden: true, note: "Hot" })], {
      facts,
    })
    expect(screen.getByText("Spanish latte")).toBeVisible()
    expect(screen.getByText("In the kitchen")).toBeVisible()
    expect(
      screen.getByText("· Large · Oat milk · Hot · Price changed")
    ).toBeVisible()
  })

  it("changes a size from the choices row and shows the message when it is refused", async () => {
    const change = vi.fn(async () => "That size is sold out")
    const facts = new Map<string, CartLineFacts>([
      [
        "line-1",
        {
          choices: [
            {
              name: "Size",
              value: "v-1",
              options: [
                { value: "v-1", label: "Small" },
                { value: "v-2", label: "Large" },
              ],
            },
          ],
        },
      ],
    ])
    renderCart([accessoryLine()], { facts, onChangeItem: change })
    const user = userEvent.setup()
    await openLine(user, "CASE Case")
    await user.click(
      screen.getByRole("combobox", { name: "Size of CASE Case" })
    )
    await user.click(await screen.findByRole("option", { name: "Large" }))
    await waitFor(() => expect(change).toHaveBeenCalledWith("line-1", "v-2"))
    expect(await screen.findByText("That size is sold out")).toBeVisible()
  })

  it("drops an amount on its way for the old size when the size changes", async () => {
    let finishSave: (message: string | null) => void = () => {}
    let finishChange: () => void = () => {}
    const save = vi.fn(
      () => new Promise<string | null>((resolve) => (finishSave = resolve))
    )
    function SizeHarness() {
      const [line, setLine] = useState(accessoryLine())
      return (
        <SellCart
          lines={[line]}
          lineAmount={amount}
          onRemove={() => {}}
          onConfirm={() => {}}
          onSaveAccessory={save}
          onSaveService={async () => null}
          onSaveDevice={async () => null}
          facts={
            new Map<string, CartLineFacts>([
              [
                "line-1",
                {
                  choices: [
                    {
                      name: "Size",
                      value:
                        line.kind === "accessory" ? line.variant_id : "v-1",
                      options: [
                        { value: "v-1", label: "Small" },
                        { value: "v-2", label: "Large" },
                      ],
                    },
                  ],
                },
              ],
            ])
          }
          onChangeItem={(_key, variantId) =>
            new Promise((resolve) => {
              finishChange = () => {
                setLine(
                  accessoryLine({ variant_id: variantId, unit_price: "30.00" })
                )
                resolve(null)
              }
            })
          }
        />
      )
    }
    render(<SizeHarness />)
    const user = userEvent.setup()
    await openLine(user, "CASE Case")
    const quantity = screen.getByLabelText("Quantity for CASE Case")
    const price = screen.getByLabelText("Unit price for CASE Case")
    await user.clear(quantity)
    await user.type(quantity, "2{Enter}")
    await waitFor(() => expect(save).toHaveBeenCalledTimes(1))
    // One more, waiting behind the first.
    await user.clear(quantity)
    await user.type(quantity, "3{Enter}")

    await user.click(
      screen.getByRole("combobox", { name: "Size of CASE Case" })
    )
    await user.click(await screen.findByRole("option", { name: "Large" }))
    await waitFor(() => expect(quantity).toBeDisabled())
    expect(price).toBeDisabled()

    await act(async () => finishChange())
    expect(price).toHaveValue("30.00")
    expect(quantity).toHaveValue("1")
    await act(async () => finishSave("The item changed."))
    // Nothing typed for Small is saved on Large, now or on the next blur.
    await user.click(price)
    await user.tab()
    expect(price).toHaveValue("30.00")
    expect(save).toHaveBeenCalledTimes(1)
  })

  it("shows the warranty row on devices only, with a hint for several devices", async () => {
    const onChange = vi.fn()
    const warranty = {
      value: "",
      options: [{ value: "w-1", label: "12 months" }],
      onChange,
    }
    const { unmount } = renderCart([deviceLine, accessoryLine()], { warranty })
    const user = userEvent.setup()
    await openLine(user, "iPhone 15")
    expect(screen.getByText("Warranty")).toBeVisible()
    expect(screen.queryByText("For every device in this sale")).toBeNull()
    unmount()

    renderCart(
      [deviceLine, { ...deviceLine, key: "line-4", label: "iPhone 16" }],
      { warranty }
    )
    await openLine(userEvent.setup(), "iPhone 15")
    expect(
      screen.getAllByText("For every device in this sale")[0]
    ).toBeVisible()
    expect(
      screen.getByRole("combobox", { name: "Warranty for iPhone 15" })
    ).toHaveTextContent("Default terms")
  })

  it("shows a stay row that opens the stay, with nights and a price a night", async () => {
    const onOpen = vi.fn()
    const facts = new Map<string, CartLineFacts>([
      ["line-1", { stay: { text: "11 - 13 Dec", onOpen } }],
    ])
    renderCart([accessoryLine({ quantity: "2" })], { facts })
    const user = userEvent.setup()
    // Nights are not a quantity badge.
    expect(
      screen.getByRole("button", { name: /^CASE Case, QAR 40.00/ })
    ).toBeVisible()
    await openLine(user, "CASE Case")
    expect(screen.getByText("Nights")).toBeVisible()
    expect(screen.getByText("Price a night")).toBeVisible()
    await user.click(screen.getByRole("button", { name: /^Stay/ }))
    expect(onOpen).toHaveBeenCalled()
  })

  it("opens a line when its add-ons panel is open, and closing the line closes the panel", async () => {
    const onAddons = vi.fn()
    renderCart([accessoryLine()], {
      addonItems: new Set(["v-1"]),
      addonsOpenKey: "line-1",
      addonPanel: <div id="sell-line-addons-line-1">Panel</div>,
      onAddons,
    })
    const user = userEvent.setup()
    expect(screen.getByText("Panel")).toBeVisible()
    expect(
      screen.getByRole("button", { name: "Add-ons for CASE Case" })
    ).toHaveAttribute("aria-expanded", "true")
    await user.click(screen.getByRole("button", { name: "Close CASE Case" }))
    expect(onAddons).toHaveBeenCalledWith("line-1")
  })

  it("keeps a note field on every open line, saves it on leave and refuses card numbers", async () => {
    const onSaveNote = vi.fn()
    const onNoteInvalid = vi.fn()
    renderCart([accessoryLine()], { onSaveNote, onNoteInvalid })
    const user = userEvent.setup()
    await openLine(user, "CASE Case")
    const note = screen.getByLabelText("Kitchen note for CASE Case")
    expect(note).toHaveAttribute("placeholder", "Add a note")
    await user.type(note, "No onions{Enter}")
    expect(onSaveNote).toHaveBeenCalledWith("line-1", "No onions")
    await user.clear(note)
    await user.type(note, "4111 1111 1111 1111{Enter}")
    expect(
      await screen.findByText("Leave card numbers out of kitchen notes.")
    ).toBeVisible()
    expect(onNoteInvalid).toHaveBeenLastCalledWith("line-1", true)
  })

  it("opens nothing after the open line is removed", async () => {
    render(
      <Harness
        initial={[
          accessoryLine(),
          accessoryLine({ key: "line-9", variant_id: "v-9", label: "Cable" }),
        ]}
      />
    )
    const user = userEvent.setup()
    await openLine(user, "CASE Case")
    await user.click(screen.getByRole("button", { name: "Remove CASE Case" }))
    expect(screen.getByRole("button", { name: /^Cable/ })).toHaveAttribute(
      "aria-expanded",
      "false"
    )
  })
})
