import {
  cleanup,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, describe, expect, it, vi } from "vite-plus/test"

import type { AuthUser, SalesWorkItem } from "@/lib/types"
import {
  bodyOf,
  cableVariant,
  deferredResponse,
  json,
  page,
  plannedSale,
  renderQuotes,
  urlOf,
} from "./quotes-test-support"

const authMock = vi.hoisted(() => ({
  user: { id: "owner-1", username: "owner", role: "owner" } as AuthUser,
}))

vi.mock("@/lib/auth", () => ({
  useAuth: () => ({ user: authMock.user, isLoading: false, isError: false }),
}))

vi.mock("@/components/ui/sidebar", () => ({
  SidebarTrigger: ({ className }: { className?: string }) => (
    <button type="button" className={className} aria-label="Toggle Sidebar" />
  ),
}))

afterEach(() => {
  authMock.user = { id: "owner-1", username: "owner", role: "owner" }
  vi.unstubAllGlobals()
})

const basePrice = {
  price: "15.00",
  source_type: "base",
  source_label: "Base price",
  price_group_id: null,
}

const customers = [
  {
    id: "customer-1",
    display_name: "Maya Stores",
    is_customer: true,
    is_supplier: false,
    is_active: true,
    effective_customer_payment_terms_days: 30,
  },
]

const baseUnits = [
  { id: "unit-each", name: "Each", symbol: "pc", is_active: true },
]

/** The editor's save state, read from its indicator. */
function autosaveStatus() {
  return document
    .querySelector('[data-slot="autosave-indicator"]')
    ?.getAttribute("data-status")
}

function draftQuote(): SalesWorkItem {
  return {
    ...plannedSale(),
    status: "draft",
    issued_at: null,
    has_price_changes: false,
    lines: plannedSale().lines.map((line) => ({
      ...line,
      current_unit_price: "10.00",
      price_changed: false,
    })),
  }
}

const deviceSeven = {
  id: "device-7",
  variant_id: "variant-phone",
  condition_at_acquisition: "new",
  status: "available",
  identifiers: [
    {
      id: "i-7",
      identifier_type: "imei",
      value: "356000000000777",
      manufacturer_scope: null,
    },
  ],
}

/** A saved iPhone unit line, priced for walk-in customers. */
function deviceLine(): SalesWorkItem["lines"][number] {
  return {
    ...draftQuote().lines[0],
    id: "line-device",
    kind: "device",
    device_id: "device-7",
    variant_id: "variant-phone",
    product_name: "iPhone 15",
    item_name: "256 GB Black",
    sku: "IP15-256-BLK",
    base_unit_symbol: null,
    quantity: "1.0000",
    unit_price: "3000.00",
    line_amount: "3000.00",
    current_unit_price: "3000.00",
  }
}

async function addItem(
  user: ReturnType<typeof userEvent.setup>,
  query: string,
  option: RegExp
) {
  await user.type(screen.getByRole("combobox", { name: "Add item" }), query)
  await user.click(await screen.findByRole("option", { name: option }))
}

describe("QuoteEditorPage", () => {
  it("starts a new quote with its placeholder, / and Ctrl+S, the memo behind More details and two types", async () => {
    vi.stubGlobal("innerWidth", 390)
    const writes: string[] = []
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = urlOf(input)
        if (init?.method === "POST" || init?.method === "PUT") writes.push(url)
        if (url.endsWith("/api/parties")) return json(customers)
        if (url.endsWith("/api/variants")) return json([cableVariant()])
        if (url.endsWith("/api/catalog/base-units")) return json(baseUnits)
        return json([])
      })
    )
    const user = userEvent.setup()
    renderQuotes("/quotes/new?customer=customer-1")
    expect(
      await screen.findByRole("heading", { level: 3, name: "No items yet" })
    ).toBeInTheDocument()
    await user.keyboard("/")
    expect(screen.getByRole("combobox", { name: "Add item" })).toHaveFocus()
    // Ctrl+S never opens the browser's save dialog; with no lines there is
    // nothing complete to save yet.
    expect(
      fireEvent.keyDown(document.activeElement ?? document.body, {
        key: "s",
        ctrlKey: true,
      })
    ).toBe(false)

    const toggle = screen.getByRole("button", { name: "More details" })
    expect(toggle).toHaveAttribute("aria-expanded", "false")
    expect(screen.queryByLabelText("Internal memo")).not.toBeInTheDocument()
    await user.click(screen.getByRole("tab", { name: "Preview" }))
    expect(
      await screen.findByText("Add a customer and an item to see the quote.")
    ).toBeInTheDocument()
    await user.click(screen.getByRole("tab", { name: "Edit" }))
    await user.click(screen.getByRole("button", { name: "More details" }))
    await user.type(await screen.findByLabelText("Internal memo"), "Call first")
    // A held value keeps the section open: collapsing would hide it.
    await user.click(screen.getByRole("button", { name: "More details" }))
    expect(
      screen.getByRole("button", { name: "More details" })
    ).toHaveAttribute("aria-expanded", "true")
    expect(screen.getByLabelText("Internal memo")).toHaveAccessibleDescription(
      "Not printed."
    )

    await user.click(screen.getByRole("combobox", { name: "Type" }))
    expect(
      await screen.findByRole("option", { name: "Quote" })
    ).toBeInTheDocument()
    expect(
      screen.getByRole("option", { name: "Sales order" })
    ).toBeInTheDocument()
    expect(screen.getAllByRole("option")).toHaveLength(2)
    expect(writes).toHaveLength(0)
  })

  it("quotes a quantity item without a unit, like a sale, and creates once", async () => {
    const writes: unknown[] = []
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = urlOf(input)
        if (url.endsWith("/api/variants"))
          return json([
            cableVariant(),
            cableVariant({
              id: "variant-legacy",
              sku: "LEGACY-CABLE",
              name: "Legacy cable",
              base_unit_id: null,
            }),
          ])
        if (url.includes("/api/pricing/resolve")) return json(basePrice)
        if (url.endsWith("/api/sales-work") && init?.method === "POST") {
          writes.push(bodyOf(init))
          return json({
            ...draftQuote(),
            id: "work-new",
            work_number: "QT-000077",
            version: 1,
          })
        }
        if (url.endsWith("/api/sales-work/work-new"))
          return json({
            ...draftQuote(),
            id: "work-new",
            work_number: "QT-000077",
            version: 1,
          })
        return json([])
      })
    )
    const user = userEvent.setup()
    const { router } = renderQuotes("/quotes/new")
    expect(
      await screen.findByRole("heading", { name: "New quote" })
    ).toBeInTheDocument()
    await addItem(user, "Legacy", /Legacy cable/)
    await waitFor(() => expect(writes).toHaveLength(1))
    expect(screen.queryByText(/no longer for sale/)).toBeNull()
    expect(
      screen.queryByRole("button", { name: "Refresh catalog choices" })
    ).toBeNull()
    expect(writes[0]).toMatchObject({
      idempotency_key: expect.any(String),
      kind: "quotation",
      party_id: null,
      lines: [
        {
          kind: "accessory",
          variant_id: "variant-legacy",
          quantity: "1",
          unit_price: "15.00",
        },
      ],
    })
    await waitFor(() =>
      expect(router.state.location.pathname).toBe("/quotes/work-new")
    )
    expect(
      await screen.findByRole("heading", { name: "QT-000077" })
    ).toBeInTheDocument()
    expect(writes).toHaveLength(1)
  })

  it("creates a customer inline, and opens an old held URL as a quotation with its offer rows", async () => {
    const created = {
      id: "customer-new",
      display_name: "Noor Trading",
      is_customer: true,
      is_supplier: false,
      is_active: true,
    }
    let partyCreated = false
    const partyWrites: unknown[] = []
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = urlOf(input)
        if (url.endsWith("/api/parties") && init?.method === "POST") {
          partyWrites.push(bodyOf(init))
          partyCreated = true
          return json(created)
        }
        if (url.endsWith("/api/parties"))
          return json(partyCreated ? [created] : [])
        return json([])
      })
    )
    const user = userEvent.setup()
    renderQuotes("/quotes/new")
    await user.type(
      await screen.findByRole("combobox", { name: "Customer" }),
      "Noor Trading"
    )
    await user.click(
      await screen.findByRole("option", {
        name: "Add customer “Noor Trading”",
      })
    )
    const sheet = await screen.findByRole("dialog", { name: "Add customer" })
    expect(within(sheet).getByRole("textbox", { name: /name/i })).toHaveValue(
      "Noor Trading"
    )
    await user.click(
      within(sheet).getByRole("button", { name: "Save and select" })
    )
    await waitFor(() => expect(partyWrites).toHaveLength(1))
    expect(partyWrites[0]).toMatchObject({
      display_name: "Noor Trading",
      is_customer: true,
      source_context: "sale",
    })
    await waitFor(() =>
      expect(
        screen.queryByRole("dialog", { name: "Add customer" })
      ).not.toBeInTheDocument()
    )
    await waitFor(() =>
      expect(screen.getByRole("combobox", { name: "Customer" })).toHaveValue(
        "Noor Trading"
      )
    )
    expect(
      screen.getByRole("heading", { name: "New quote" })
    ).toBeInTheDocument()
    cleanup()

    // An old new-held URL opens a quotation with the customer and their
    // price, and the offer rows follow the quote settings.
    authMock.user = {
      ...authMock.user,
      capabilities: ["sales_document_issue"],
    } as AuthUser
    const posts: unknown[] = []
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = urlOf(input)
        if (url.endsWith("/api/settings"))
          return json({
            quote_validity_days: 10,
            quote_default_terms: "50% deposit.",
          })
        if (url.endsWith("/api/parties")) return json(customers)
        if (url.endsWith("/api/variants")) return json([cableVariant()])
        if (url.endsWith("/api/catalog/base-units")) return json(baseUnits)
        if (url.includes("/api/pricing/resolve"))
          return json({
            ...basePrice,
            price: url.includes("party_id=customer-1") ? "12.50" : "15.00",
          })
        if (url.endsWith("/api/sales-work") && init?.method === "POST") {
          posts.push(bodyOf(init))
          return json({
            ...draftQuote(),
            id: "work-new",
            kind: "quotation",
            work_number: "QT-000009",
            customer_reference: "PO-7",
          })
        }
        if (url.endsWith("/api/sales-work/work-new"))
          return json({
            ...draftQuote(),
            id: "work-new",
            kind: "quotation",
            work_number: "QT-000009",
            customer_reference: "PO-7",
          })
        return json([])
      })
    )
    const { router } = renderQuotes(
      "/quotes/new?type=held_cart&customer=customer-1"
    )
    expect(
      await screen.findByRole("heading", { name: "New quote" })
    ).toBeInTheDocument()
    await waitFor(() =>
      expect(screen.getByRole("combobox", { name: "Customer" })).toHaveValue(
        "Maya Stores"
      )
    )
    expect(screen.getByLabelText("Valid until")).toBeInTheDocument()
    await waitFor(() =>
      expect(screen.getByLabelText("Terms")).toHaveValue("50% deposit.")
    )
    await user.type(screen.getByLabelText("Reference"), "PO-7{Enter}")
    await addItem(user, "USB", /USB-C Cable/)
    await waitFor(() => expect(posts).toHaveLength(1))
    expect(posts[0]).toMatchObject({
      kind: "quotation",
      party_id: "customer-1",
      lines: [{ variant_id: "variant-1", quantity: "1", unit_price: "12.50" }],
    })
    // The offer is saved with the draft; fields left alone follow settings.
    expect(posts[0]).toMatchObject({
      customer_reference: "PO-7",
      terms: null,
      valid_until: null,
    })
    await waitFor(() =>
      expect(router.state.location.pathname).toBe("/quotes/work-new")
    )
    // The created draft keeps its saved line (a fast first save once handed
    // over an empty draft) and the offer edits.
    expect(
      screen.getByRole("table", { name: "Line items" })
    ).toBeInTheDocument()
    expect(screen.getByLabelText("Reference")).toHaveValue("PO-7")
    await user.click(screen.getByRole("tab", { name: "Preview" }))
    const preview = await screen.findByRole("article", {
      name: "Draft quote preview",
    })
    expect(within(preview).getByText("PO-7")).toBeInTheDocument()
    expect(within(preview).getByText("50% deposit.")).toBeInTheDocument()
    expect(within(preview).getByText(/^Valid until /)).toBeInTheDocument()
  })

  it("autosaves a saved draft with its expected version and keeps a cleared memo open", async () => {
    const item = draftQuote()
    const puts: unknown[] = []
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = urlOf(input)
        if (url.endsWith("/api/sales-work/work-1") && init?.method === "PUT") {
          puts.push(bodyOf(init))
          return json({ ...item, version: item.version + puts.length })
        }
        if (url.endsWith("/api/sales-work/work-1")) return json(item)
        if (url.endsWith("/api/variants")) return json([cableVariant()])
        if (url.endsWith("/api/catalog/base-units"))
          return json([
            { id: "unit-each", name: "Each", symbol: "pc", is_active: true },
          ])
        if (url.includes("/api/sales-work/page")) return page([])
        return json([])
      })
    )
    const user = userEvent.setup()
    renderQuotes("/quotes/work-1")
    expect(
      await screen.findByRole("heading", { name: "QT-000001" })
    ).toBeInTheDocument()
    const quantity = await screen.findByLabelText("Quantity")
    expect(quantity).toHaveValue("2.0000")
    expect(screen.getByLabelText("Internal memo")).toHaveValue(
      "September quote"
    )
    await waitFor(() => expect(autosaveStatus()).toBe("saved"))
    await user.clear(quantity)
    await user.type(quantity, "4")
    await waitFor(() => expect(puts).toHaveLength(1))
    expect(puts[0]).toMatchObject({
      expected_version: 2,
      kind: "quotation",
      party_id: "customer-1",
      memo: "September quote",
      lines: [
        {
          id: "line-1",
          variant_id: "variant-1",
          quantity: "4",
          unit_price: "10.00",
        },
      ],
    })
    await waitFor(() => expect(autosaveStatus()).toBe("saved"))
    // A saved memo opens More details; clearing it never collapses the
    // section under the cursor.
    const toggle = screen.getByRole("button", { name: "More details" })
    expect(toggle).toHaveAttribute("aria-expanded", "true")
    await user.clear(screen.getByLabelText("Internal memo"))
    expect(toggle).toHaveAttribute("aria-expanded", "true")
    await waitFor(() =>
      expect(puts.at(-1)).toMatchObject({ expected_version: 3, memo: "" })
    )
  })

  it("chooses warranty terms for a device quote and saves them with the draft", async () => {
    const item = { ...draftQuote(), lines: [deviceLine()] }
    const puts: unknown[] = []
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = urlOf(input)
        if (url.endsWith("/api/sales-work/work-1") && init?.method === "PUT") {
          puts.push(bodyOf(init))
          return json({ ...item, version: item.version + puts.length })
        }
        if (url.endsWith("/api/sales-work/work-1")) return json(item)
        if (url.endsWith("/api/devices/device-7")) return json(deviceSeven)
        if (url.endsWith("/api/warranty-policies"))
          return json([
            {
              id: "warranty-6m",
              name: "Six months",
              duration_days: 180,
              coverage_text: "Covers faults",
              is_active: true,
            },
          ])
        if (url.endsWith("/api/variants")) return json([cableVariant()])
        if (url.endsWith("/api/catalog/base-units")) return json(baseUnits)
        if (url.includes("/api/sales-work/page")) return page([])
        return json([])
      })
    )
    const user = userEvent.setup()
    renderQuotes("/quotes/work-1")
    const picker = await screen.findByRole("combobox", {
      name: "Warranty terms",
    })
    await waitFor(() => expect(autosaveStatus()).toBe("saved"))
    await user.click(picker)
    await user.click(await screen.findByRole("option", { name: "Six months" }))
    await waitFor(() =>
      expect(puts.at(-1)).toMatchObject({ warranty_policy_id: "warranty-6m" })
    )
  })

  it("hides and clears the warranty when the last device line is removed", async () => {
    const item = {
      ...draftQuote(),
      warranty_policy_id: "warranty-6m",
      lines: [...draftQuote().lines, deviceLine()],
    }
    const puts: {
      warranty_policy_id: string | null
      lines: { id?: string }[]
    }[] = []
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = urlOf(input)
        if (url.endsWith("/api/sales-work/work-1") && init?.method === "PUT") {
          const body = bodyOf(init) as (typeof puts)[number]
          puts.push(body)
          return json({
            ...item,
            version: item.version + puts.length,
            warranty_policy_id: body.warranty_policy_id,
            lines: item.lines.filter((line) =>
              body.lines.some((sent) => sent.id === line.id)
            ),
          })
        }
        if (url.endsWith("/api/sales-work/work-1")) return json(item)
        if (url.endsWith("/api/devices/device-7")) return json(deviceSeven)
        if (url.endsWith("/api/warranty-policies"))
          return json([
            {
              id: "warranty-6m",
              name: "Six months",
              duration_days: 180,
              coverage_text: "Covers faults",
              is_active: true,
            },
          ])
        if (url.endsWith("/api/variants")) return json([cableVariant()])
        if (url.endsWith("/api/catalog/base-units")) return json(baseUnits)
        if (url.includes("/api/sales-work/page")) return page([])
        return json([])
      })
    )
    const user = userEvent.setup()
    renderQuotes("/quotes/work-1")
    expect(
      await screen.findByRole("combobox", { name: "Warranty terms" })
    ).toBeInTheDocument()
    await waitFor(() => expect(autosaveStatus()).toBe("saved"))
    await user.click(screen.getByRole("button", { name: /^Remove iPhone 15/ }))
    await waitFor(() =>
      expect(
        screen.queryByRole("combobox", { name: "Warranty terms" })
      ).not.toBeInTheDocument()
    )
    await waitFor(() =>
      expect(puts.at(-1)).toMatchObject({
        warranty_policy_id: null,
        lines: [{ id: draftQuote().lines[0].id }],
      })
    )
  })

  it("hides warranty terms when the quote has no device", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = urlOf(input)
        if (url.endsWith("/api/sales-work/work-1")) return json(draftQuote())
        if (url.endsWith("/api/variants")) return json([cableVariant()])
        if (url.endsWith("/api/catalog/base-units")) return json(baseUnits)
        if (url.includes("/api/sales-work/page")) return page([])
        return json([])
      })
    )
    renderQuotes("/quotes/work-1")
    expect(await screen.findByLabelText("Quantity")).toBeInTheDocument()
    expect(
      screen.queryByRole("combobox", { name: "Warranty terms" })
    ).not.toBeInTheDocument()
  })

  it("reviews a conflicting save, retries on the reloaded version or discards local edits", async () => {
    const item = draftQuote()
    const puts: { expected_version: number }[] = []
    let gets = 0
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = urlOf(input)
        if (url.endsWith("/api/sales-work/work-1") && init?.method === "PUT") {
          puts.push(bodyOf(init) as { expected_version: number })
          if (puts.length === 1)
            return json(
              {
                error: {
                  code: "conflict",
                  message: "saved sale changed; refresh and retry",
                },
              },
              409
            )
          return json({ ...item, version: 4 })
        }
        if (url.endsWith("/api/sales-work/work-1")) {
          gets += 1
          return json(gets > 1 ? { ...item, version: 3, memo: "Theirs" } : item)
        }
        if (url.endsWith("/api/variants")) return json([cableVariant()])
        if (url.endsWith("/api/catalog/base-units"))
          return json([
            { id: "unit-each", name: "Each", symbol: "pc", is_active: true },
          ])
        return json([])
      })
    )
    const user = userEvent.setup()
    renderQuotes("/quotes/work-1")
    const memo = await screen.findByLabelText("Internal memo")
    await user.type(memo, " mine")
    await waitFor(() => expect(autosaveStatus()).toBe("conflict"))
    expect(puts[0]?.expected_version).toBe(2)
    expect(
      screen.getAllByRole("button", { name: "Send quote" })[0]
    ).toBeDisabled()
    await user.click(screen.getByRole("button", { name: "Review" }))
    const dialog = await screen.findByRole("dialog", {
      name: "This draft changed elsewhere",
    })
    await user.click(
      within(dialog).getByRole("button", { name: "Reload and keep my edits" })
    )
    await waitFor(() => expect(puts).toHaveLength(2))
    expect(puts[1]).toMatchObject({
      expected_version: 3,
      memo: "September quote mine",
    })
    await waitFor(() => expect(autosaveStatus()).toBe("saved"))
    cleanup()

    // Discard mine takes the version saved elsewhere instead.
    gets = 0
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = urlOf(input)
        if (url.endsWith("/api/sales-work/work-1") && init?.method === "PUT")
          return json({ error: { code: "conflict", message: "changed" } }, 409)
        if (url.endsWith("/api/sales-work/work-1")) {
          gets += 1
          return json(gets > 1 ? { ...item, version: 3, memo: "Theirs" } : item)
        }
        if (url.endsWith("/api/variants")) return json([cableVariant()])
        if (url.endsWith("/api/catalog/base-units"))
          return json([
            { id: "unit-each", name: "Each", symbol: "pc", is_active: true },
          ])
        return json([])
      })
    )
    renderQuotes("/quotes/work-1")
    const mine = await screen.findByLabelText("Internal memo")
    await user.type(mine, " mine")
    await user.click(await screen.findByRole("button", { name: "Review" }))
    await user.click(
      within(
        await screen.findByRole("dialog", {
          name: "This draft changed elsewhere",
        })
      ).getByRole("button", { name: "Discard mine" })
    )
    await waitFor(() => expect(mine).toHaveValue("Theirs"))
    await waitFor(() => expect(autosaveStatus()).toBe("saved"))
  })

  it("locks the draft while sending, keeps every entry after a rejection, then lands on the sent quote", async () => {
    const item = draftQuote()
    const issued = { ...item, status: "issued", version: 3 } as SalesWorkItem
    const rejected = deferredResponse()
    const requests: { url: string; body: unknown }[] = []
    const puts: unknown[] = []
    // After a real issue the record reads back as issued: returning the
    // draft here would hide the draft-to-record swap.
    let saved = false
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = urlOf(input)
        if (init?.method === "POST") {
          requests.push({ url, body: bodyOf(init) })
          if (requests.length === 1) return rejected.promise
          saved = true
          return json(issued)
        }
        if (url.endsWith("/api/sales-work/work-1")) {
          if (init?.method === "PUT") puts.push(bodyOf(init))
          return json(saved ? issued : item)
        }
        if (url.endsWith("/api/parties")) return json(customers)
        if (url.endsWith("/api/variants")) return json([cableVariant()])
        if (url.endsWith("/api/catalog/base-units")) return json(baseUnits)
        return json([])
      })
    )
    const user = userEvent.setup()
    const { router } = renderQuotes("/quotes/work-1")
    await screen.findByRole("heading", { name: "QT-000001" })
    const sendQuote = () =>
      screen.getAllByRole("button", { name: "Send quote" })[0]
    await waitFor(() => expect(sendQuote()).toBeEnabled())
    await user.click(sendQuote())
    let dialog = await screen.findByRole("dialog", { name: "Send quote?" })
    await user.click(within(dialog).getByRole("button", { name: "Send quote" }))
    await waitFor(() => expect(requests).toHaveLength(1))
    expect(
      within(dialog).getByRole("button", { name: "Working…" })
    ).toBeDisabled()
    expect(within(dialog).getByRole("button", { name: "Back" })).toBeDisabled()
    await user.keyboard("{Escape}")
    expect(screen.getByRole("dialog")).toBeInTheDocument()
    expect(requests).toEqual([
      {
        url: expect.stringMatching(/\/api\/sales-work\/work-1\/issue$/),
        body: { expected_version: 2 },
      },
    ])
    rejected.resolve(
      json(
        {
          error: { code: "conflict", message: "Work changed; review it again" },
        },
        409
      )
    )
    expect(
      await within(dialog).findByText(/Work changed; review it again/)
    ).toBeInTheDocument()
    await user.click(within(dialog).getByRole("button", { name: "Back" }))
    expect(screen.getByLabelText("Quantity")).toHaveValue("2.0000")
    expect(screen.getByLabelText("Unit price (QAR)")).toHaveValue("10.00")
    expect(screen.getByLabelText("Internal memo")).toHaveValue(
      "September quote"
    )
    expect(requests).toHaveLength(1)

    await user.click(sendQuote())
    dialog = await screen.findByRole("dialog", { name: "Send quote?" })
    await user.click(within(dialog).getByRole("button", { name: "Send quote" }))
    // The editor swaps to the record page with a success alert and a New
    // quote next action.
    expect(await screen.findByText("Quote sent")).toBeInTheDocument()
    expect(
      screen.getByRole("heading", { name: "QT-000001" })
    ).toBeInTheDocument()
    expect(screen.getByRole("link", { name: "New quote" })).toHaveAttribute(
      "href",
      "/quotes/new"
    )
    expect(router.state.location.search).toMatchObject({ done: "issued" })
    // Autosave never fires after the issue.
    const putsAfterIssue = puts.length
    await settle(300)
    expect(puts.length).toBe(putsAfterIssue)
    // Dismissing clears the flag but stays on the record page.
    await user.click(screen.getByRole("button", { name: "Dismiss" }))
    await waitFor(() => expect(router.state.location.search).toMatchObject({}))
    expect(screen.queryByText("Quote sent")).not.toBeInTheDocument()
  })

  it("accepts a draft sales order with the explicit price choice, never for a cashier", async () => {
    const item: SalesWorkItem = {
      ...draftQuote(),
      kind: "sales_order",
      work_number: "SO-000002",
      has_price_changes: true,
      keep_preview: { gross: "20.00", discount: "2.00", net: "18.00" },
      refresh_preview: { gross: "24.00", discount: "2.40", net: "21.60" },
      lines: plannedSale().lines,
    }
    const accepts: unknown[] = []
    const accepted = { ...item, status: "accepted", version: 3 }
    let saved = false
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = urlOf(input)
        if (url.endsWith("/api/sales-work/work-1/accept")) {
          accepts.push(bodyOf(init))
          saved = true
          return json(accepted)
        }
        if (url.endsWith("/api/sales-work/work-1"))
          return json(saved ? accepted : item)
        if (url.endsWith("/api/variants")) return json([cableVariant()])
        if (url.endsWith("/api/catalog/base-units"))
          return json([
            { id: "unit-each", name: "Each", symbol: "pc", is_active: true },
          ])
        return json([])
      })
    )
    const user = userEvent.setup()
    const { router } = renderQuotes("/quotes/work-1")
    await screen.findByRole("heading", { name: "SO-000002" })
    await waitFor(() =>
      expect(
        screen.getAllByRole("button", { name: "Mark as accepted" })[0]
      ).toBeEnabled()
    )
    await user.click(
      screen.getAllByRole("button", { name: "Mark as accepted" })[0]
    )
    const dialog = await screen.findByRole("dialog", {
      name: "Accept SO-000002",
    })
    expect(
      within(dialog).getByRole("radio", {
        name: /Keep saved prices · QAR 18.00/,
      })
    ).toBeChecked()
    await user.click(
      within(dialog).getByRole("radio", {
        name: /Use current prices · QAR 21.60/,
      })
    )
    await user.click(
      within(dialog).getByRole("button", { name: "Mark as accepted" })
    )
    await waitFor(() => expect(accepts).toHaveLength(1))
    expect(accepts[0]).toEqual({
      expected_version: 2,
      revalidation_token: "token-refresh",
      price_action: "refresh",
    })
    // Acceptance lands on the record page with a success alert.
    expect(
      await screen.findByRole("heading", { name: "SO-000002" })
    ).toBeInTheDocument()
    expect(await screen.findByText("Order accepted")).toBeInTheDocument()
    expect(screen.getByRole("link", { name: "New quote" })).toHaveAttribute(
      "href",
      "/quotes/new"
    )
    expect(router.state.location.search).toMatchObject({ done: "accepted" })
    cleanup()

    // A cashier is never offered order acceptance.
    authMock.user = { id: "cashier-1", username: "cashier", role: "cashier" }
    const order: SalesWorkItem = { ...draftQuote(), kind: "sales_order" }
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = urlOf(input)
        if (url.endsWith("/api/sales-work/work-1")) return json(order)
        return json([])
      })
    )
    renderQuotes("/quotes/work-1")
    await screen.findByRole("heading", { name: "QT-000001" })
    expect(
      screen.queryByRole("button", { name: "Mark as accepted" })
    ).toBeNull()
  })

  it("reprices saved lines, devices included, when the customer changes and previews their terms", async () => {
    const item: SalesWorkItem = {
      ...draftQuote(),
      kind: "held_cart",
      party_id: null,
      party_name: null,
      lines: draftQuote().lines.map((line) => ({
        ...line,
        unit_price: "15.00",
        current_unit_price: "15.00",
        line_amount: "30.00",
      })),
    }
    const puts: unknown[] = []
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = urlOf(input)
        if (url.endsWith("/api/sales-work/work-1") && init?.method === "PUT") {
          puts.push(bodyOf(init))
          return json({ ...item, version: 3 })
        }
        if (url.endsWith("/api/sales-work/work-1")) return json(item)
        if (url.endsWith("/api/parties")) return json(customers)
        if (url.endsWith("/api/variants")) return json([cableVariant()])
        if (url.endsWith("/api/catalog/base-units")) return json(baseUnits)
        if (url.includes("/api/pricing/resolve"))
          return json({
            ...basePrice,
            price: url.includes("party_id=customer-1") ? "12.50" : "15.00",
          })
        return json([])
      })
    )
    const user = userEvent.setup()
    renderQuotes("/quotes/work-1")
    const price = await screen.findByLabelText("Unit price (QAR)")
    expect(screen.getByRole("combobox", { name: "Type" })).toHaveTextContent(
      "Held sale"
    )
    expect(price).toHaveValue("15.00")
    await user.click(screen.getByRole("combobox", { name: "Customer" }))
    await user.click(await screen.findByRole("option", { name: /Maya Stores/ }))
    await waitFor(() => expect(price).toHaveValue("12.50"))
    await waitFor(() => expect(puts).toHaveLength(1))
    expect(puts[0]).toMatchObject({
      expected_version: 2,
      party_id: "customer-1",
      lines: [{ id: "line-1", unit_price: "12.50" }],
    })
    await user.click(screen.getByRole("tab", { name: "Preview" }))
    const preview = await screen.findByRole("article", {
      name: "Draft quote preview",
    })
    expect(within(preview).getByText("Maya Stores")).toBeInTheDocument()
    expect(within(preview).getByText("30 days")).toBeInTheDocument()
    cleanup()

    // A saved device line shows product, variant and the unit's IMEI, and
    // follows the new customer's price too.
    const pricing = stubDeferredPricing({
      ...unassignedDraft(),
      lines: [deviceLine()],
    })
    renderQuotes("/quotes/work-1")
    const table = await screen.findByRole("table", { name: "Line items" })
    expect(
      within(table).getByText("iPhone 15 · 256 GB Black")
    ).toBeInTheDocument()
    expect(
      await within(table).findByText("356000000000777")
    ).toBeInTheDocument()
    expect(within(table).queryByText("IP15-256-BLK")).not.toBeInTheDocument()
    await chooseCustomer(user, /Maya Stores/)
    await waitFor(() => expect(pricing.resolves).toHaveLength(1))
    expect(pricing.resolves[0]).toContain("item_kind=variant")
    expect(pricing.resolves[0]).toContain("item_id=variant-phone")
    pricing.release("customer-1", "2850.00")
    await waitFor(() =>
      expect(pricing.puts.at(-1)).toMatchObject({
        party_id: "customer-1",
        lines: [
          { id: "line-device", device_id: "device-7", unit_price: "2850.00" },
        ],
      })
    )
  })
})

const twoCustomers = [
  ...customers,
  {
    id: "customer-2",
    display_name: "Noor Trading",
    is_customer: true,
    is_supplier: false,
    is_active: true,
    effective_customer_payment_terms_days: 0,
  },
]

/** A saved held cart without a customer whose cable follows the base price. */
function unassignedDraft(): SalesWorkItem {
  return {
    ...draftQuote(),
    kind: "held_cart",
    party_id: null,
    party_name: null,
    lines: draftQuote().lines.map((line) => ({
      ...line,
      unit_price: "15.00",
      current_unit_price: "15.00",
      line_amount: "30.00",
    })),
  }
}

/**
 * Serves `item` with price resolutions held until the test releases them,
 * keyed by the requested customer.
 */
function stubDeferredPricing(item: SalesWorkItem) {
  const pending = new Map<string, ReturnType<typeof deferredResponse>>()
  const puts: Record<string, unknown>[] = []
  const resolves: string[] = []
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = urlOf(input)
      if (url.endsWith("/api/sales-work/work-1") && init?.method === "PUT") {
        puts.push(bodyOf(init) as Record<string, unknown>)
        return json({ ...item, version: item.version + puts.length })
      }
      if (url.endsWith("/api/sales-work/work-1")) return json(item)
      if (url.endsWith("/api/devices/device-7")) return json(deviceSeven)
      if (url.endsWith("/api/parties")) return json(twoCustomers)
      if (url.endsWith("/api/variants")) return json([cableVariant()])
      if (url.endsWith("/api/catalog/base-units")) return json(baseUnits)
      if (url.includes("/api/pricing/resolve")) {
        resolves.push(url)
        const party = new URL(url, "http://local").searchParams.get("party_id")
        const response = deferredResponse()
        pending.set(party ?? "", response)
        return response.promise
      }
      return json([])
    })
  )
  return {
    puts,
    resolves,
    release(party: string, price: string) {
      pending.get(party)?.resolve(json({ ...basePrice, price }))
    },
  }
}

async function chooseCustomer(
  user: ReturnType<typeof userEvent.setup>,
  name: RegExp
) {
  await user.click(screen.getByRole("combobox", { name: "Customer" }))
  await user.click(await screen.findByRole("option", { name }))
}

function settle(ms = 700) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

describe("QuoteEditorPage customer repricing", () => {
  it("ignores a slower reprice for an earlier customer and keeps a price entered meanwhile", async () => {
    const pricing = stubDeferredPricing(unassignedDraft())
    const user = userEvent.setup()
    renderQuotes("/quotes/work-1")
    const price = await screen.findByLabelText("Unit price (QAR)")
    await chooseCustomer(user, /Maya Stores/)
    await waitFor(() => expect(pricing.resolves).toHaveLength(1))
    await chooseCustomer(user, /Noor Trading/)
    await waitFor(() => expect(pricing.resolves).toHaveLength(2))

    pricing.release("customer-2", "11.00")
    await waitFor(() => expect(price).toHaveValue("11.00"))
    pricing.release("customer-1", "12.50")
    await waitFor(() => expect(pricing.puts.length).toBeGreaterThan(0))
    await settle()
    expect(price).toHaveValue("11.00")
    expect(screen.getByRole("combobox", { name: "Customer" })).toHaveValue(
      "Noor Trading"
    )
    expect(pricing.puts.at(-1)).toMatchObject({
      party_id: "customer-2",
      lines: [{ id: "line-1", unit_price: "11.00" }],
    })
    expect(pricing.puts.some((body) => body.party_id === "customer-1")).toBe(
      false
    )
    cleanup()

    // A price entered while the prices load is kept.
    const loading = stubDeferredPricing(unassignedDraft())
    renderQuotes("/quotes/work-1")
    const entered = await screen.findByLabelText("Unit price (QAR)")
    await chooseCustomer(user, /Maya Stores/)
    await waitFor(() => expect(loading.resolves).toHaveLength(1))
    await user.clear(entered)
    await user.type(price, "9.75")

    loading.release("customer-1", "12.50")
    await waitFor(() =>
      expect(loading.puts.at(-1)).toMatchObject({ party_id: "customer-1" })
    )
    expect(entered).toHaveValue("9.75")
    expect(loading.puts.at(-1)).toMatchObject({
      party_id: "customer-1",
      lines: [{ id: "line-1", unit_price: "9.75" }],
    })
  })
})

describe("QuoteEditorPage price entry", () => {
  function stubSaved(item: SalesWorkItem) {
    const puts: Record<string, unknown>[] = []
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = urlOf(input)
        if (url.endsWith("/api/sales-work/work-1") && init?.method === "PUT") {
          puts.push(bodyOf(init) as Record<string, unknown>)
          return json({ ...item, version: item.version + puts.length })
        }
        if (url.endsWith("/api/sales-work/work-1")) return json(item)
        if (url.endsWith("/api/parties")) return json(customers)
        if (url.endsWith("/api/variants")) return json([cableVariant()])
        if (url.endsWith("/api/catalog/base-units")) return json(baseUnits)
        return json([])
      })
    )
    return puts
  }

  it("saves nothing for a price the server would reject, then the corrected price, and explains Retry after a timeout", async () => {
    const puts = stubSaved(draftQuote())
    const user = userEvent.setup()
    renderQuotes("/quotes/work-1")
    const price = await screen.findByLabelText("Unit price (QAR)")
    await waitFor(() => expect(autosaveStatus()).toBe("saved"))
    await user.clear(price)
    await user.paste("12.345")
    expect(
      await screen.findByText(/unit price above zero with up to 2 decimals/)
    ).toBeInTheDocument()
    await waitFor(() => expect(autosaveStatus()).toBe("incomplete"))
    await settle()
    expect(puts).toHaveLength(0)
    await user.type(price, "{Backspace}")
    await waitFor(() => expect(puts).toHaveLength(1))
    expect(puts[0]).toMatchObject({
      lines: [{ id: "line-1", unit_price: "12.34" }],
    })
    await waitFor(() => expect(autosaveStatus()).toBe("saved"))
    // Units are found through the shared item search; the editor does not
    // list every available device up front.
    const requested = vi
      .mocked(globalThis.fetch)
      .mock.calls.map(([input]) => urlOf(input))
    expect(requested.some((url) => url.includes("/api/devices?"))).toBe(false)
    cleanup()

    // A timed-out save says Retry sends the same save once.
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = urlOf(input)
        if (url.endsWith("/api/sales-work/work-1") && init?.method === "PUT")
          return json(
            { error: { code: "gateway_timeout", message: "Save refused" } },
            504
          )
        if (url.endsWith("/api/sales-work/work-1")) return json(draftQuote())
        if (url.endsWith("/api/parties")) return json(customers)
        if (url.endsWith("/api/variants")) return json([cableVariant()])
        if (url.endsWith("/api/catalog/base-units")) return json(baseUnits)
        return json([])
      })
    )
    renderQuotes("/quotes/work-1")
    await screen.findByLabelText("Unit price (QAR)")
    await user.type(screen.getByLabelText("Internal memo"), "x")
    expect(
      await screen.findByText(/Try again — it won’t be saved twice/)
    ).toBeInTheDocument()
  })
})
