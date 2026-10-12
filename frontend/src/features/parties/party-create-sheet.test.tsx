import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, describe, expect, it, vi } from "vite-plus/test"

import { PartyCreateSheet } from "./party-create-sheet"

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
      <PartyCreateSheet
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

describe("PartyCreateSheet", () => {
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
    await user.type(
      screen.getByRole("textbox", { name: "Person name" }),
      "Aisha"
    )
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
    await user.type(
      screen.getByRole("textbox", { name: "Person name" }),
      " Aisha "
    )
    await user.type(
      screen.getByRole("textbox", { name: "Phone" }),
      "+974 5555 1234"
    )
    await user.click(screen.getByRole("button", { name: "Save and select" }))
    expect(
      await screen.findByRole("textbox", { name: "Person name" })
    ).toHaveValue("")
    expect(onSelected).toHaveBeenCalledWith("new-person")
    expect(requests[0]?.body).toMatchObject({
      display_name: "Aisha",
      entity_type: "person",
      phone: "+974 5555 1234",
      is_customer: true,
      is_supplier: true,
      source_context: "trade_in",
    })
  })
})

describe("inline company buyer", () => {
  it("keeps the company primary and retains contact edits after a rejected save", async () => {
    const requests: Record<string, unknown>[] = []
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init?: RequestInit) => {
        if (init?.method !== "POST") return new Response("[]", { status: 200 })
        if (typeof init.body !== "string")
          throw new Error("Expected JSON party body")
        requests.push(JSON.parse(init.body))
        return requests.length === 1
          ? new Response(
              JSON.stringify({
                error: {
                  code: "validation_failed",
                  message: "Review company details",
                },
              }),
              { status: 422, headers: { "Content-Type": "application/json" } }
            )
          : new Response(JSON.stringify({ id: "company-1" }), {
              status: 201,
              headers: { "Content-Type": "application/json" },
            })
      })
    )
    const selected = vi.fn()
    renderSheet(selected)
    const user = userEvent.setup()
    expect(
      screen.queryByLabelText("Contact person (optional)")
    ).not.toBeInTheDocument()
    await user.click(screen.getByRole("radio", { name: "Company" }))
    await user.click(screen.getByRole("button", { name: "More details" }))
    await user.type(
      screen.getByRole("textbox", { name: "Company name" }),
      "Demo Gulf Trading"
    )
    await user.type(
      screen.getByLabelText("Contact person (optional)"),
      "Demo purchasing contact"
    )
    await user.type(
      screen.getByLabelText("Legal name (optional)"),
      "Demo Gulf Trading WLL"
    )
    await user.type(
      screen.getByRole("textbox", { name: "Email" }),
      "accounts@example.invalid"
    )
    await user.type(
      screen.getByLabelText("Contact email (optional)"),
      "buyer@example.invalid"
    )
    await user.type(
      screen.getByLabelText("Contact job title (optional)"),
      "Purchasing manager"
    )
    await user.click(screen.getByRole("button", { name: "Save and select" }))
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Review company details"
    )
    expect(screen.getByRole("textbox", { name: "Company name" })).toHaveValue(
      "Demo Gulf Trading"
    )
    expect(screen.getByLabelText("Contact person (optional)")).toHaveValue(
      "Demo purchasing contact"
    )
    expect(screen.getByLabelText("Contact email (optional)")).toHaveValue(
      "buyer@example.invalid"
    )
    expect(screen.getByLabelText("Contact job title (optional)")).toHaveValue(
      "Purchasing manager"
    )
    expect(selected).not.toHaveBeenCalled()
    expect(requests[0]).toMatchObject({
      entity_type: "company",
      display_name: "Demo Gulf Trading",
      contact_name: "Demo purchasing contact",
      legal_name: "Demo Gulf Trading WLL",
      email: "accounts@example.invalid",
      contact_email: "buyer@example.invalid",
      contact_role: "Purchasing manager",
    })
    await user.click(screen.getByRole("button", { name: "Save and select" }))
    expect(selected).toHaveBeenCalledWith("company-1")
  })

  it("does not erase company facts when the draft type changes", async () => {
    renderSheet(vi.fn())
    const user = userEvent.setup()
    await user.click(screen.getByRole("radio", { name: "Company" }))
    await user.click(screen.getByRole("button", { name: "More details" }))
    await user.type(
      screen.getByRole("textbox", { name: "Company name" }),
      "Demo company"
    )
    await user.type(
      screen.getByLabelText("Contact person (optional)"),
      "Demo contact"
    )
    await user.type(
      screen.getByLabelText("Contact email (optional)"),
      "buyer@example.invalid"
    )
    await user.type(
      screen.getByLabelText("Contact job title (optional)"),
      "Buyer"
    )
    await user.click(screen.getByRole("radio", { name: "Person" }))
    expect(screen.getByLabelText("Contact email (optional)")).toHaveValue(
      "buyer@example.invalid"
    )
    expect(screen.getByLabelText("Contact job title (optional)")).toHaveValue(
      "Buyer"
    )
    expect(screen.getByRole("textbox", { name: "Person name" })).toHaveValue(
      "Demo company"
    )
    expect(screen.getByLabelText("Contact name (optional)")).toHaveValue(
      "Demo contact"
    )
    await user.click(screen.getByRole("radio", { name: "Company" }))
    expect(screen.getByLabelText("Contact person (optional)")).toHaveValue(
      "Demo contact"
    )
  })
})
