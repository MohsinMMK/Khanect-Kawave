import { Invoice01Icon } from "@hugeicons/core-free-icons"
import { render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { describe, expect, it, vi } from "vite-plus/test"

import { Button } from "@/components/ui/button"

import { RegisterEmpty } from "./register-empty"

describe("RegisterEmpty", () => {
  it("names a first-use register with no buttons by default", () => {
    render(<RegisterEmpty icon={Invoice01Icon} title="No invoices yet" />)
    expect(
      screen.getByRole("heading", { level: 2, name: "No invoices yet" })
    ).toBeInTheDocument()
    expect(screen.queryByRole("button")).not.toBeInTheDocument()
  })

  it("offers Clear filters when filters hide every row", async () => {
    const onClearFilters = vi.fn()
    render(
      <RegisterEmpty
        icon={Invoice01Icon}
        title="No matching invoices"
        description="Try another invoice number, customer or date."
        filtered
        onClearFilters={onClearFilters}
      />
    )
    expect(
      screen.getByText("Try another invoice number, customer or date.")
    ).toBeInTheDocument()
    await userEvent.click(screen.getByRole("button", { name: "Clear filters" }))
    expect(onClearFilters).toHaveBeenCalledTimes(1)
  })

  it("shows the first-use next step from the action slot", async () => {
    const onNewSale = vi.fn()
    render(
      <RegisterEmpty
        icon={Invoice01Icon}
        title="No invoices yet"
        action={
          <Button type="button" variant="outline" onClick={onNewSale}>
            New sale
          </Button>
        }
      />
    )
    await userEvent.click(screen.getByRole("button", { name: "New sale" }))
    expect(onNewSale).toHaveBeenCalledTimes(1)
    expect(
      screen.queryByRole("button", { name: "Clear filters" })
    ).not.toBeInTheDocument()
  })

  it("teaches a first-use register in numbered steps, never when filtered", () => {
    const steps = [
      "onboarding.empty.catalog.1",
      "onboarding.empty.catalog.2",
    ] as const
    const { rerender } = render(
      <RegisterEmpty
        icon={Invoice01Icon}
        steps={steps}
        title="No products yet"
      />
    )
    const list = screen.getByRole("list", { name: "How to start" })
    expect(list.querySelectorAll("li")).toHaveLength(2)
    expect(list).toHaveTextContent("Add a product: its brand, model and price.")

    rerender(
      <RegisterEmpty
        filtered
        icon={Invoice01Icon}
        onClearFilters={vi.fn()}
        steps={steps}
        title="No matching products"
      />
    )
    expect(screen.queryByRole("list", { name: "How to start" })).toBeNull()
  })
})
