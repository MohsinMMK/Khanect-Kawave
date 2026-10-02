import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, describe, expect, it, vi } from "vite-plus/test"

import { QuickPartySheet } from "./quick-party-sheet"

afterEach(() => vi.unstubAllGlobals())

function renderSheet(
  onSelected: (partyId: string) => void,
  existingParties: Array<{
    id: string
    display_name: string
    is_customer: boolean
    is_supplier: boolean
    is_active: boolean
    phone?: string
    email?: string
  }> = []
) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  render(
    <QueryClientProvider client={client}>
      <QuickPartySheet
        open
        onOpenChange={vi.fn()}
        origin="trade_in"
        kind="both"
        existingParties={existingParties}
        onSelected={onSelected}
      />
    </QueryClientProvider>
  )
}

describe("QuickPartySheet", () => {
  it("requires explicit distinct-person confirmation before saving a matching new profile", async () => {
    const fetchMock = vi.fn(
      async () =>
        new Response(JSON.stringify({ id: "distinct-person" }), {
          status: 201,
          headers: { "Content-Type": "application/json" },
        })
    )
    vi.stubGlobal("fetch", fetchMock)
    const onSelected = vi.fn()
    renderSheet(onSelected, [
      {
        id: "existing-person",
        display_name: "Aisha",
        is_customer: true,
        is_supplier: true,
        is_active: true,
        phone: "+974 5555 1234",
      },
    ])
    const user = userEvent.setup()
    await user.type(screen.getByRole("textbox", { name: "Name" }), "Aisha")
    await user.type(
      screen.getByRole("textbox", { name: "Phone" }),
      "+974 5555 1234"
    )
    const saveButton = screen.getByRole("button", { name: "Save and select" })
    expect(saveButton).toBeDisabled()
    expect(fetchMock).not.toHaveBeenCalled()
    await user.click(
      screen.getByRole("checkbox", { name: /This is a different person/ })
    )
    expect(saveButton).toBeEnabled()
    await user.click(saveButton)
    expect(onSelected).toHaveBeenCalledWith("distinct-person")
  })

  it("selects an existing matching person without creating a duplicate", async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal("fetch", fetchMock)
    const onSelected = vi.fn()
    renderSheet(onSelected, [
      {
        id: "person-1",
        display_name: "Aisha",
        is_customer: true,
        is_supplier: true,
        is_active: true,
        phone: "+974 5555 1234",
      },
    ])
    const user = userEvent.setup()
    await user.type(
      screen.getByRole("textbox", { name: "Phone" }),
      "+974 5555 1234"
    )
    expect(
      screen.getByRole("button", { name: "Save and select" })
    ).toBeDisabled()
    await user.click(screen.getByRole("button", { name: "Use Aisha" }))
    expect(onSelected).toHaveBeenCalledWith("person-1")
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it("creates a dual-role trade-in person and selects the saved profile", async () => {
    const requests: Array<{ url: string; body: unknown }> = []
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init?: RequestInit) => {
        requests.push({
          url,
          body: typeof init?.body === "string" ? JSON.parse(init.body) : null,
        })
        return new Response(JSON.stringify({ id: "new-person" }), {
          status: 201,
          headers: { "Content-Type": "application/json" },
        })
      })
    )
    const onSelected = vi.fn()
    renderSheet(onSelected)
    const user = userEvent.setup()
    await user.type(screen.getByRole("textbox", { name: "Name" }), " Aisha ")
    await user.type(
      screen.getByRole("textbox", { name: "Phone" }),
      "+974 5555 1234"
    )
    await user.click(screen.getByRole("button", { name: "Save and select" }))
    expect(await screen.findByRole("textbox", { name: "Name" })).toHaveValue("")
    expect(onSelected).toHaveBeenCalledWith("new-person")
    expect(requests[0]?.body).toMatchObject({
      display_name: "Aisha",
      phone: "+974 5555 1234",
      is_customer: true,
      is_supplier: true,
      source_context: "trade_in",
    })
  })
})
