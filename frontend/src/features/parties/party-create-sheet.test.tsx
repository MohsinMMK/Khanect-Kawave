import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, describe, expect, it, vi } from "vite-plus/test"

import { PartyCreateSheet } from "./party-create-sheet"
import type { ExistingParty, PartyKind } from "./party-matches"

afterEach(() => vi.unstubAllGlobals())

function renderSheet({
  onSelected = vi.fn(),
  kind = "both",
  origin = "trade_in",
  existingParties = [],
  initialName,
}: {
  onSelected?: (partyId: string) => void
  kind?: PartyKind
  origin?: "sale" | "purchase" | "trade_in"
  existingParties?: ExistingParty[]
  initialName?: string
} = {}) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  render(
    <QueryClientProvider client={client}>
      <PartyCreateSheet
        open
        onOpenChange={vi.fn()}
        origin={origin}
        kind={kind}
        existingParties={existingParties}
        onSelected={onSelected}
        initialName={initialName}
      />
    </QueryClientProvider>
  )
  return screen.findByRole("dialog")
}

/** Records each POST body and answers with the given party ids in turn. */
function stubPosts(...answers: Response[]) {
  const posted: Record<string, unknown>[] = []
  const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => {
    if (init?.method !== "POST") return new Response("[]", { status: 200 })
    posted.push(typeof init.body === "string" ? JSON.parse(init.body) : {})
    return (
      answers.shift() ??
      new Response(JSON.stringify({ id: "unexpected" }), { status: 500 })
    )
  })
  vi.stubGlobal("fetch", fetchMock)
  return { posted, fetchMock }
}

const created = (id: string) =>
  new Response(JSON.stringify({ id, display_name: id }), {
    status: 201,
    headers: { "Content-Type": "application/json" },
  })

describe("PartyCreateSheet", () => {
  it("uses a matching person, or saves a new one only after confirming it is different", async () => {
    const { posted } = stubPosts(created("distinct-person"))
    const onSelected = vi.fn()
    const sheet = await renderSheet({
      onSelected,
      existingParties: [
        {
          id: "person-1",
          display_name: "Aisha",
          is_customer: true,
          is_supplier: true,
          is_active: true,
          phone: "+974 5555 1234",
        },
      ],
    })
    const user = userEvent.setup()

    // A matching mobile offers the saved person instead of a duplicate.
    await user.type(
      within(sheet).getByRole("textbox", { name: "Mobile" }),
      "5555 1234"
    )
    await user.click(within(sheet).getByRole("button", { name: "Use Aisha" }))
    await waitFor(() => expect(onSelected).toHaveBeenCalledWith("person-1"))
    expect(posted).toHaveLength(0)

    // Saving a new person with the same details needs explicit confirmation.
    await user.type(
      within(sheet).getByRole("textbox", { name: "Name" }),
      "Aisha"
    )
    await user.type(
      within(sheet).getByRole("textbox", { name: "Mobile" }),
      "5555 1234"
    )
    await user.click(
      within(sheet).getByRole("button", { name: "Save and select" })
    )
    expect(
      within(sheet).getByText(
        "Use the existing record, or tick that this is a different one."
      )
    ).toBeInTheDocument()
    expect(posted).toHaveLength(0)
    await user.click(
      within(sheet).getByRole("checkbox", {
        name: /This is a different person/,
      })
    )
    await user.click(
      within(sheet).getByRole("button", { name: "Save and select" })
    )
    await waitFor(() =>
      expect(onSelected).toHaveBeenLastCalledWith("distinct-person")
    )
    expect(posted).toHaveLength(1)
  })

  it("creates a dual-role trade-in person and selects the saved profile", async () => {
    const { posted } = stubPosts(created("new-person"))
    const onSelected = vi.fn()
    const sheet = await renderSheet({ onSelected })
    const user = userEvent.setup()
    expect(
      within(sheet).queryByRole("button", { name: "More details" })
    ).not.toBeInTheDocument()
    await user.type(
      within(sheet).getByRole("textbox", { name: "Name" }),
      " Aisha "
    )
    await user.type(
      within(sheet).getByRole("textbox", { name: "Mobile" }),
      "5555 1234"
    )
    await user.click(
      within(sheet).getByRole("button", { name: "Save and select" })
    )
    await waitFor(() => expect(onSelected).toHaveBeenCalledWith("new-person"))
    expect(posted[0]).toMatchObject({
      display_name: "Aisha",
      entity_type: "person",
      phone: "+974 5555 1234",
      is_customer: true,
      is_supplier: true,
      source_context: "trade_in",
    })
  })

  it("keeps the other role in More details for a sale", async () => {
    const { posted } = stubPosts(created("new-customer"))
    const sheet = await renderSheet({
      kind: "customer",
      origin: "sale",
      initialName: "Corner Store",
    })
    const user = userEvent.setup()
    expect(within(sheet).getByRole("textbox", { name: "Name" })).toHaveValue(
      "Corner Store"
    )
    expect(
      within(sheet).queryByRole("checkbox", { name: "Also a supplier" })
    ).not.toBeInTheDocument()
    await user.click(
      within(sheet).getByRole("button", { name: "More details" })
    )
    await user.click(
      within(sheet).getByRole("checkbox", { name: "Also a supplier" })
    )
    await user.click(
      within(sheet).getByRole("button", { name: "Save and select" })
    )
    await waitFor(() =>
      expect(posted[0]).toMatchObject({
        display_name: "Corner Store",
        is_customer: true,
        is_supplier: true,
        source_context: "sale",
      })
    )
  })
})

describe("inline company buyer", () => {
  it("keeps the company and its contact person after a rejected save", async () => {
    const { posted } = stubPosts(
      new Response(
        JSON.stringify({
          error: {
            code: "validation_failed",
            message: "Review company details",
          },
        }),
        { status: 422, headers: { "Content-Type": "application/json" } }
      ),
      created("company-1")
    )
    const selected = vi.fn()
    const sheet = await renderSheet({ onSelected: selected })
    const user = userEvent.setup()
    expect(
      within(sheet).queryByRole("region", { name: "Contact person" })
    ).not.toBeInTheDocument()
    await user.click(within(sheet).getByRole("combobox", { name: "Type" }))
    await user.click(await screen.findByRole("option", { name: "Company" }))
    const company = within(sheet).getByRole("region", { name: "Company" })
    const contact = within(sheet).getByRole("region", {
      name: "Contact person",
    })
    await user.type(
      within(company).getByRole("textbox", { name: "Name" }),
      "Demo Gulf Trading"
    )
    await user.type(
      within(company).getByRole("textbox", { name: "Email" }),
      "accounts@example.invalid"
    )
    await user.type(
      within(contact).getByRole("textbox", { name: "Name" }),
      "Demo purchasing contact"
    )
    await user.type(
      within(contact).getByRole("textbox", { name: "Job title" }),
      "Purchasing manager"
    )
    await user.type(
      within(contact).getByRole("textbox", { name: "Email" }),
      "buyer@example.invalid"
    )
    await user.click(
      within(sheet).getByRole("button", { name: "Save and select" })
    )
    expect(await within(sheet).findByRole("alert")).toHaveTextContent(
      "Review company details"
    )
    expect(within(company).getByRole("textbox", { name: "Name" })).toHaveValue(
      "Demo Gulf Trading"
    )
    expect(within(contact).getByRole("textbox", { name: "Name" })).toHaveValue(
      "Demo purchasing contact"
    )
    expect(selected).not.toHaveBeenCalled()
    expect(posted[0]).toMatchObject({
      entity_type: "company",
      display_name: "Demo Gulf Trading",
      email: "accounts@example.invalid",
      contact_name: "Demo purchasing contact",
      contact_role: "Purchasing manager",
      contact_email: "buyer@example.invalid",
    })
    await user.click(
      within(sheet).getByRole("button", { name: "Save and select" })
    )
    await waitFor(() => expect(selected).toHaveBeenCalledWith("company-1"))
  })
})
