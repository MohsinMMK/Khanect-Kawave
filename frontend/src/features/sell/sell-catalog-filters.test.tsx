import { render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { describe, expect, it, vi } from "vite-plus/test"

import { SellCatalogFilters } from "./sell-catalog-filters"

describe("SellCatalogFilters", () => {
  it("sends only the key typed, so an old view never undoes another", async () => {
    const onChange = vi.fn()
    // The view stays as it was: the page has not caught up with the Min yet.
    render(
      <SellCatalogFilters
        view={{ section: "phones" }}
        sections={[]}
        sectionItems={[]}
        shown={0}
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
    render(
      <SellCatalogFilters
        view={{}}
        sections={[]}
        sectionItems={[]}
        shown={0}
        onChange={onChange}
      />
    )
    const user = userEvent.setup()
    await user.type(screen.getByLabelText("Search items"), "usb")
    expect(screen.getByLabelText("Search items")).toHaveValue("usb")
    await user.click(screen.getByRole("button", { name: "Filters" }))
    await user.type(await screen.findByLabelText("Lowest price"), "12")

    expect(screen.getByLabelText("Lowest price")).toHaveValue("12")
    expect(onChange).toHaveBeenCalledWith({ q: "usb" })
    expect(onChange).toHaveBeenLastCalledWith({ min: "12" })
  })
})
