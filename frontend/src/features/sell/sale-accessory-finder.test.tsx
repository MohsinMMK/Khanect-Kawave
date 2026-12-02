import { useState } from "react"
import { render, screen, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { beforeAll, describe, expect, it, vi } from "vite-plus/test"
import {
  SaleAccessoryFinder,
  type AccessoryChoice,
} from "./sale-accessory-finder"

const capabilities = vi.hoisted(() => ({ device_identity: true }))

// A phone shop calls its stock accessories; other shops call them items.
vi.mock("@/lib/settings-query", () => ({
  useShopCapabilities: () => capabilities,
}))

function choice(
  id: string,
  title: string,
  brand: string,
  type: string
): AccessoryChoice {
  return { id, title, brand, type, sku: `SKU-${id}`, barcode: `BAR-${id}` }
}

const choices = [
  {
    ...choice("magsafe", "MagSafe Charger · 1 m", "Apple", "Chargers"),
    specs: [{ name: "Connector", value: "USB-C" }],
  },
  choice("nano", "Nano Charger 30W · White", "Anker", "Chargers"),
  choice("clear-case", "iPhone 16 Clear Case", "Apple", "Cases"),
  choice("armor", "Tough Armor Case", "Spigen", "Cases"),
  choice("backpack", "Laptop Backpack · Black", "HP", ""),
]

beforeAll(() => {
  Element.prototype.scrollIntoView = vi.fn()
})

function Harness({ onPick = vi.fn() }: { onPick?: (id: string) => void }) {
  const [selectedId, setSelectedId] = useState("")
  return (
    <>
      <button type="button" onClick={() => setSelectedId("backpack")}>
        Scan backpack
      </button>
      <SaleAccessoryFinder
        choices={choices}
        status="success"
        selectedId={selectedId}
        onRetry={vi.fn()}
        onPick={(id) => {
          onPick(id)
          setSelectedId(id)
        }}
      />
    </>
  )
}

// By label: an open list hides the rest of the page from role queries.
const search = () =>
  screen.getByLabelText("Find an accessory", { selector: "input" })

async function choose(label: string, option: string) {
  const user = userEvent.setup()
  await user.click(screen.getByLabelText(label))
  await user.click(await screen.findByRole("option", { name: option }))
}

async function openList() {
  await userEvent
    .setup()
    .click(screen.getByRole("button", { name: "Show accessories" }))
  return within(
    await screen.findByRole("listbox", { name: "Accessories" })
  ).getAllByRole("option")
}

describe("SaleAccessoryFinder", () => {
  it("drops every accessory down by type, then finds by name, brand, type or code", async () => {
    const user = userEvent.setup()
    render(<Harness />)
    expect(screen.getByText(/^5 accessories\./)).toBeInTheDocument()
    expect(screen.queryByRole("option")).not.toBeInTheDocument()
    // Typed items by type, brand and title; the item with no type last.
    expect((await openList()).map((row) => row.textContent)).toEqual([
      expect.stringContaining("iPhone 16 Clear Case"),
      expect.stringContaining("Tough Armor Case"),
      expect.stringContaining("Nano Charger"),
      expect.stringContaining("MagSafe Charger"),
      expect.stringContaining("Laptop Backpack"),
    ])

    await user.type(search(), "anker charger")
    const matches = await screen.findAllByRole("option")
    expect(matches).toHaveLength(1)
    expect(matches[0]).toHaveTextContent("Anker · Chargers · SKU-nano")

    await user.clear(search())
    await user.type(search(), "BAR-armor")
    expect(await screen.findAllByRole("option")).toHaveLength(1)
    expect(screen.getByRole("option")).toHaveTextContent("Tough Armor Case")
  })

  it("narrows brands by type and drops a brand the new type lacks", async () => {
    render(<Harness />)
    await choose("Type", "Cases")
    expect(await openList()).toHaveLength(2)
    await userEvent.setup().keyboard("{Escape}")

    await userEvent.setup().click(screen.getByLabelText("Brand"))
    expect(
      await screen.findByRole("option", { name: /Spigen/ })
    ).toBeInTheDocument()
    expect(
      screen.queryByRole("option", { name: /Anker/ })
    ).not.toBeInTheDocument()
    await userEvent
      .setup()
      .click(screen.getByRole("option", { name: /Spigen/ }))

    await choose("Type", "Chargers")
    expect(screen.getByLabelText("Brand")).toHaveTextContent("All brands")
    expect(await openList()).toHaveLength(2)
  })

  it("shows only the chosen accessory's details, with Change to choose again", async () => {
    const user = userEvent.setup()
    const onPick = vi.fn()
    render(<Harness onPick={onPick} />)
    await choose("Type", "Chargers")
    const options = await openList()
    await user.click(options[1]!)

    expect(onPick).toHaveBeenCalledWith("magsafe")
    // The search, filters and list give way to the one item.
    expect(
      screen.queryByLabelText("Find an accessory", { selector: "input" })
    ).not.toBeInTheDocument()
    expect(screen.queryByLabelText("Type")).not.toBeInTheDocument()
    expect(screen.queryByRole("option")).not.toBeInTheDocument()
    const chosen = screen.getByRole("region", { name: "Chosen accessory" })
    expect(
      within(chosen).getByRole("heading", { name: "MagSafe Charger · 1 m" })
    ).toBeInTheDocument()
    expect(within(chosen).getByText("Apple")).toBeInTheDocument()
    expect(within(chosen).getByText("Chargers")).toBeInTheDocument()
    expect(within(chosen).getByText("SKU-magsafe")).toBeInTheDocument()
    expect(within(chosen).getByText("BAR-magsafe")).toBeInTheDocument()
    expect(within(chosen).getByText("Connector")).toBeInTheDocument()
    expect(within(chosen).getByText("USB-C")).toBeInTheDocument()

    await user.click(
      within(chosen).getByRole("button", {
        name: "Change accessory, MagSafe Charger · 1 m chosen",
      })
    )
    expect(onPick).toHaveBeenLastCalledWith("")
    expect(search()).toBeInTheDocument()
  })

  it("shows an accessory chosen elsewhere, such as by a scan, the same way", async () => {
    render(<Harness />)
    await userEvent
      .setup()
      .click(screen.getByRole("button", { name: "Scan backpack" }))
    const chosen = screen.getByRole("region", { name: "Chosen accessory" })
    expect(chosen).toHaveTextContent("Laptop Backpack · Black")
    expect(chosen).toHaveTextContent("HP")
    // No blank Type row for an item with no type.
    expect(within(chosen).queryByText("Type")).not.toBeInTheDocument()
  })

  it("shows loading and a retry when accessories cannot load", async () => {
    const onRetry = vi.fn()
    const { rerender } = render(
      <SaleAccessoryFinder
        choices={[]}
        status="pending"
        selectedId=""
        onPick={vi.fn()}
        onRetry={onRetry}
      />
    )
    expect(screen.getByText("Loading accessories…")).toBeInTheDocument()
    expect(search()).toBeDisabled()

    rerender(
      <SaleAccessoryFinder
        choices={[]}
        status="error"
        selectedId=""
        onPick={vi.fn()}
        onRetry={onRetry}
      />
    )
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Could not load accessories."
    )
    await userEvent.setup().click(screen.getByRole("button", { name: "Retry" }))
    expect(onRetry).toHaveBeenCalled()
  })

  it("calls stock items in a shop that does not track phones", () => {
    capabilities.device_identity = false
    try {
      render(<Harness />)
      expect(
        screen.getByLabelText("Find an item", { selector: "input" })
      ).toBeInTheDocument()
      expect(screen.queryByText(/accessor/i)).not.toBeInTheDocument()
    } finally {
      capabilities.device_identity = true
    }
  })
})
