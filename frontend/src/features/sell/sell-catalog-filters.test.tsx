import { render, screen, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { describe, expect, it, vi } from "vite-plus/test"

import type { SellVariant } from "@/lib/types"

import {
  SellCatalogBrands,
  SellCatalogTools,
  SellViewMenu,
} from "./sell-catalog-filters"

const item = (id: string, brand: string) =>
  ({
    id,
    product_id: id,
    brand_name: brand,
    brand_id: null,
    brand_has_logo: false,
  }) as unknown as SellVariant

describe("SellCatalogTools", () => {
  it("sends only the key typed, so an old view never undoes another", async () => {
    const onChange = vi.fn()
    // The view stays as it was: the page has not caught up with the Min yet.
    render(
      <SellCatalogTools
        view={{ section: "phones" }}
        sectionItems={[]}
        onChange={onChange}
      />
    )
    const user = userEvent.setup()
    await user.click(screen.getByRole("button", { name: "Filters" }))
    await user.type(await screen.findByLabelText("Lowest price"), "1")
    await user.type(screen.getByLabelText("Highest price"), "9")

    expect(onChange.mock.calls).toEqual([[{ min: "1" }], [{ max: "9" }]])
  })

  it("keeps every key typed before the address catches up", async () => {
    const onChange = vi.fn()
    render(<SellCatalogTools view={{}} sectionItems={[]} onChange={onChange} />)
    const user = userEvent.setup()
    await user.click(screen.getByRole("button", { name: "Filters" }))
    await user.type(await screen.findByLabelText("Lowest price"), "12")

    expect(screen.getByLabelText("Lowest price")).toHaveValue("12")
    expect(onChange).toHaveBeenLastCalledWith({ min: "12" })
  })

  it("sorts from a menu and names the sort away from menu order", async () => {
    const onChange = vi.fn()
    const { rerender } = render(
      <SellCatalogTools view={{}} sectionItems={[]} onChange={onChange} />
    )
    const user = userEvent.setup()
    await user.click(screen.getByRole("button", { name: "Sort" }))
    await user.click(await screen.findByRole("menuitemradio", { name: "Name" }))
    expect(onChange).toHaveBeenCalledWith({ sort: "name" })

    rerender(
      <SellCatalogTools
        view={{ sort: "name" }}
        sectionItems={[]}
        onChange={onChange}
      />
    )
    await user.click(screen.getByRole("button", { name: "Sort, Name" }))
    await user.click(
      await screen.findByRole("menuitemradio", { name: "Menu order" })
    )
    expect(onChange).toHaveBeenLastCalledWith({ sort: undefined })
  })
})

describe("SellViewMenu", () => {
  it("switches between Gallery and List", async () => {
    const onChange = vi.fn()
    render(<SellViewMenu value="gallery" onChange={onChange} />)
    const user = userEvent.setup()
    await user.click(screen.getByRole("button", { name: "View" }))
    expect(
      await screen.findByRole("menuitemradio", { name: "Gallery" })
    ).toHaveAttribute("aria-checked", "true")
    await user.click(screen.getByRole("menuitemradio", { name: "List" }))
    expect(onChange).toHaveBeenCalledWith("list")
  })
})

describe("SellCatalogBrands", () => {
  it("shows the count and brand chips when a section sells two brands", async () => {
    const onChange = vi.fn()
    render(
      <SellCatalogBrands
        view={{}}
        sectionItems={[item("a", "Anker"), item("b", "Belkin")]}
        shown={2}
        onChange={onChange}
      />
    )
    expect(screen.getByText("2 items")).toBeVisible()
    const brands = screen.getByRole("group", { name: "Brand" })
    await userEvent
      .setup()
      .click(within(brands).getByRole("button", { name: "Belkin" }))
    expect(onChange).toHaveBeenCalledWith({ brand: "Belkin" })
  })

  it("only says the count to screen readers for a one-brand section", () => {
    render(
      <SellCatalogBrands
        view={{}}
        sectionItems={[item("a", "Cravings"), item("b", "Cravings")]}
        shown={1}
        onChange={vi.fn()}
      />
    )
    expect(screen.getByText("1 item")).toHaveClass("sr-only")
    expect(screen.queryByRole("group", { name: "Brand" })).toBeNull()
  })

  it("keeps All brands to clear a brand the section does not sell", async () => {
    const onChange = vi.fn()
    render(
      <SellCatalogBrands
        view={{ brand: "Anker" }}
        sectionItems={[item("a", "Cravings")]}
        shown={0}
        onChange={onChange}
      />
    )
    await userEvent
      .setup()
      .click(screen.getByRole("button", { name: "All brands" }))
    expect(onChange).toHaveBeenCalledWith({ brand: undefined })
  })
})
