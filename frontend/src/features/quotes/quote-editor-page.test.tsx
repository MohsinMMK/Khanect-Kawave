import { screen, waitFor, within } from "@testing-library/react"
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

async function addItem(
  user: ReturnType<typeof userEvent.setup>,
  query: string,
  option: RegExp
) {
  await user.type(screen.getByRole("combobox", { name: "Add item" }), query)
  await user.click(await screen.findByRole("option", { name: option }))
}

describe("QuoteEditorPage", () => {
  it.each([390, 1280])(
    "offers only quotation and sales order for a new quote at %s px",
    async (width) => {
      vi.stubGlobal("innerWidth", width)
      vi.stubGlobal(
        "fetch",
        vi.fn(async () => json([]))
      )
      renderQuotes("/quotes/new")
      const user = userEvent.setup()
      await user.click(await screen.findByRole("combobox", { name: "Type" }))
      expect(
        await screen.findByRole("option", { name: "Quote" })
      ).toBeInTheDocument()
      expect(
        screen.getByRole("option", { name: "Sales order" })
      ).toBeInTheDocument()
      expect(screen.getAllByRole("option")).toHaveLength(2)
    }
  )
  it.each(["missing", "inactive"] as const)(
    "blocks a quantity item with a %s base unit, refreshes choices without losing its draft, then creates once",
    async (prerequisite) => {
      let configured = false
      const writes: unknown[] = []
      vi.stubGlobal(
        "fetch",
        vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
          const url = urlOf(input)
          if (url.endsWith("/api/variants"))
            return json([
              cableVariant({
                id: "variant-legacy",
                sku: "LEGACY-CABLE",
                name: "Legacy cable",
                base_unit_id:
                  configured || prerequisite === "inactive"
                    ? "unit-each"
                    : null,
              }),
            ])
          if (url.endsWith("/api/catalog/base-units"))
            return json([
              {
                id: "unit-each",
                name: "Each",
                symbol: "ea",
                is_active: configured,
              },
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
      expect(
        await screen.findByText(/This item needs a unit/)
      ).toBeInTheDocument()
      const quantity = screen.getByLabelText("Quantity")
      await user.clear(quantity)
      await user.type(quantity, "3")
      expect(
        screen.getAllByRole("button", { name: "Save draft" })[0]
      ).toBeDisabled()
      expect(writes).toHaveLength(0)

      configured = true
      await user.click(
        screen.getByRole("button", { name: "Refresh catalog choices" })
      )
      await waitFor(() =>
        expect(screen.queryByText(/This item needs a unit/)).toBeNull()
      )
      expect(quantity).toHaveValue("3")
      expect(screen.getByLabelText("Unit price (QAR)")).toHaveValue("15.00")
      await user.click(screen.getAllByRole("button", { name: "Save draft" })[0])
      await waitFor(() => expect(writes).toHaveLength(1))
      expect(writes[0]).toMatchObject({
        idempotency_key: expect.any(String),
        kind: "quotation",
        party_id: null,
        lines: [
          {
            kind: "accessory",
            variant_id: "variant-legacy",
            quantity: "3",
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
    }
  )

  it("creates a new customer inline and keeps the new draft", async () => {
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
  })

  it("autosaves a saved draft with its expected version", async () => {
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
  })

  it("shows saved device lines as product and variant with the unit's IMEI", async () => {
    const item: SalesWorkItem = {
      ...draftQuote(),
      lines: [
        {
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
        },
      ],
    }
    const deviceReads: string[] = []
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = urlOf(input)
        if (url.endsWith("/api/sales-work/work-1")) return json(item)
        if (url.endsWith("/api/devices/device-7")) {
          deviceReads.push(url)
          return json({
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
          })
        }
        if (url.includes("/api/sales-work/page")) return page([])
        return json([])
      })
    )
    renderQuotes("/quotes/work-1")
    const table = await screen.findByRole("table", { name: "Line items" })
    expect(
      within(table).getByText("iPhone 15 · 256 GB Black")
    ).toBeInTheDocument()
    expect(
      await within(table).findByText("356000000000777")
    ).toBeInTheDocument()
    expect(within(table).queryByText("IP15-256-BLK")).not.toBeInTheDocument()
    expect(deviceReads).toHaveLength(1)
  })

  it("reviews a conflicting save and retries on the reloaded version", async () => {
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
  })

  it("discards local edits for the version saved elsewhere", async () => {
    const item = draftQuote()
    let gets = 0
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
    const user = userEvent.setup()
    renderQuotes("/quotes/work-1")
    const memo = await screen.findByLabelText("Internal memo")
    await user.type(memo, " mine")
    await user.click(await screen.findByRole("button", { name: "Review" }))
    await user.click(
      within(
        await screen.findByRole("dialog", {
          name: "This draft changed elsewhere",
        })
      ).getByRole("button", { name: "Discard mine" })
    )
    await waitFor(() => expect(memo).toHaveValue("Theirs"))
    await waitFor(() => expect(autosaveStatus()).toBe("saved"))
  })

  it.each(["issue", "cancel"] as const)(
    "locks the draft during %s and keeps every entry after a rejection",
    async (action) => {
      const item = draftQuote()
      const response = deferredResponse()
      const requests: { url: string; body: unknown }[] = []
      vi.stubGlobal(
        "fetch",
        vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
          const url = urlOf(input)
          if (init?.method === "POST") {
            requests.push({ url, body: bodyOf(init) })
            return response.promise
          }
          if (url.endsWith("/api/sales-work/work-1")) return json(item)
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
      await screen.findByRole("heading", { name: "QT-000001" })
      if (action === "issue") {
        await waitFor(() =>
          expect(
            screen.getAllByRole("button", { name: "Send quote" })[0]
          ).toBeEnabled()
        )
        await user.click(
          screen.getAllByRole("button", { name: "Send quote" })[0]
        )
      } else {
        await user.click(screen.getByRole("button", { name: "Actions" }))
        await user.click(
          await screen.findByRole("menuitem", { name: "Discard draft" })
        )
      }
      const dialog = await screen.findByRole("dialog")
      await user.click(
        within(dialog).getByRole("button", {
          name: action === "issue" ? "Send quote" : "Discard draft",
        })
      )
      await waitFor(() => expect(requests).toHaveLength(1))
      expect(
        within(dialog).getByRole("button", { name: "Working…" })
      ).toBeDisabled()
      expect(
        within(dialog).getByRole("button", { name: "Back" })
      ).toBeDisabled()
      await user.keyboard("{Escape}")
      expect(screen.getByRole("dialog")).toBeInTheDocument()
      expect(requests).toEqual([
        {
          url: expect.stringMatching(
            new RegExp(`/api/sales-work/work-1/${action}$`)
          ),
          body: { expected_version: 2 },
        },
      ])
      response.resolve(
        json(
          {
            error: {
              code: "conflict",
              message: "Work changed; review it again",
            },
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
    }
  )

  it("accepts a draft sales order with the explicit price choice", async () => {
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
  })

  it("does not offer order acceptance to a cashier", async () => {
    authMock.user = { id: "cashier-1", username: "cashier", role: "cashier" }
    const item: SalesWorkItem = { ...draftQuote(), kind: "sales_order" }
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = urlOf(input)
        if (url.endsWith("/api/sales-work/work-1")) return json(item)
        return json([])
      })
    )
    renderQuotes("/quotes/work-1")
    await screen.findByRole("heading", { name: "QT-000001" })
    expect(
      screen.queryByRole("button", { name: "Mark as accepted" })
    ).toBeNull()
  })

  it("creates a quotation from an old new-held URL, keeping the customer and customer price", async () => {
    const posts: unknown[] = []
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = urlOf(input)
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
          })
        }
        if (url.endsWith("/api/sales-work/work-new"))
          return json({
            ...draftQuote(),
            id: "work-new",
            kind: "quotation",
            work_number: "QT-000009",
          })
        return json([])
      })
    )
    const user = userEvent.setup()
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
    await addItem(user, "USB", /USB-C Cable/)
    await waitFor(() => expect(posts).toHaveLength(1))
    expect(posts[0]).toMatchObject({
      kind: "quotation",
      party_id: "customer-1",
      lines: [{ variant_id: "variant-1", quantity: "1", unit_price: "12.50" }],
    })
    await waitFor(() =>
      expect(router.state.location.pathname).toBe("/quotes/work-new")
    )
  })

  it("reprices following lines when the customer changes and previews their terms", async () => {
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
  it("ignores a slower reprice for an earlier customer choice", async () => {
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
  })

  it("keeps a price entered while the customer's prices were loading", async () => {
    const pricing = stubDeferredPricing(unassignedDraft())
    const user = userEvent.setup()
    renderQuotes("/quotes/work-1")
    const price = await screen.findByLabelText("Unit price (QAR)")
    await chooseCustomer(user, /Maya Stores/)
    await waitFor(() => expect(pricing.resolves).toHaveLength(1))
    await user.clear(price)
    await user.type(price, "9.75")

    pricing.release("customer-1", "12.50")
    await waitFor(() =>
      expect(pricing.puts.at(-1)).toMatchObject({ party_id: "customer-1" })
    )
    expect(price).toHaveValue("9.75")
    expect(pricing.puts.at(-1)).toMatchObject({
      party_id: "customer-1",
      lines: [{ id: "line-1", unit_price: "9.75" }],
    })
  })

  it("reprices a reopened device line for the new customer", async () => {
    const item: SalesWorkItem = {
      ...unassignedDraft(),
      lines: [
        {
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
        },
      ],
    }
    const pricing = stubDeferredPricing(item)
    const user = userEvent.setup()
    renderQuotes("/quotes/work-1")
    await screen.findByRole("table", { name: "Line items" })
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

  it("saves nothing for a price the server would reject, then saves the corrected price", async () => {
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
  })

  it("names the base unit choice by the base unit while a pack is selected", async () => {
    const item: SalesWorkItem = {
      ...draftQuote(),
      lines: [
        {
          ...draftQuote().lines[0],
          pack_version_id: "pack-box",
          pack_name: "Box",
          pack_symbol: "box",
          transaction_quantity: "2",
          quantity: "20.0000",
          current_unit_price: null,
        },
      ],
    }
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = urlOf(input)
        if (url.endsWith("/api/sales-work/work-1")) return json(item)
        if (url.endsWith("/api/variants")) return json([cableVariant()])
        if (url.endsWith("/api/catalog/base-units")) return json(baseUnits)
        if (url.endsWith("/api/catalog/unit-profiles"))
          return json([
            {
              variant_id: "variant-1",
              tracking_mode: "quantity",
              base_unit_id: "unit-each",
              base_unit_name: "Each",
              base_unit_symbol: "pc",
              stock_precision_class: "whole",
              configuration_version: 1,
              status: "configured",
              packs: [
                {
                  id: "pack-box",
                  pack_key: "box",
                  version: 1,
                  variant_id: "variant-1",
                  name: "Box",
                  symbol: "box",
                  stock_numerator: "10",
                  stock_denominator: "1",
                  is_active: true,
                  superseded_by_id: null,
                },
              ],
            },
          ])
        return json([])
      })
    )
    const user = userEvent.setup()
    renderQuotes("/quotes/work-1")
    const unit = await screen.findByRole("combobox", { name: "Unit" })
    await user.click(unit)
    expect(
      await screen.findByRole("option", { name: "pc" })
    ).toBeInTheDocument()
    expect(
      screen.getByRole("option", { name: "Box (box)" })
    ).toBeInTheDocument()
  })

  it("lets a cashier enter a first price only where no price is configured", async () => {
    authMock.user = { id: "cashier-1", username: "cashier", role: "cashier" }
    const item: SalesWorkItem = {
      ...draftQuote(),
      lines: [
        { ...draftQuote().lines[0], current_unit_price: "10.00" },
        {
          ...draftQuote().lines[0],
          id: "line-2",
          line_no: 2,
          kind: "service",
          variant_id: null,
          service_id: "service-1",
          product_name: null,
          item_name: "Screen fitting",
          sku: null,
          base_unit_symbol: null,
          quantity: "1.0000",
          unit_price: "25.00",
          line_amount: "25.00",
          current_unit_price: null,
        },
      ],
    }
    const puts = stubSaved(item)
    const user = userEvent.setup()
    renderQuotes("/quotes/work-1")
    const table = await screen.findByRole("table", { name: "Line items" })
    const priceInputs = () =>
      within(table).queryAllByRole("textbox", { name: "Unit price (QAR)" })
    // The configured cable price stays read-only; the unpriced service is
    // the one price a cashier may enter.
    await waitFor(() => expect(priceInputs()).toHaveLength(1))
    const [price] = priceInputs()
    expect(price).toHaveValue("25.00")
    await user.clear(price)
    await user.type(price, "30")
    await waitFor(() => expect(puts).toHaveLength(1))
    expect(puts[0]).toMatchObject({
      lines: [
        { id: "line-1", unit_price: "10.00" },
        { id: "line-2", service_id: "service-1", unit_price: "30" },
      ],
    })
  })

  it("moves a cashier's stale saved price to the current price on the first edit", async () => {
    authMock.user = { id: "cashier-1", username: "cashier", role: "cashier" }
    const item: SalesWorkItem = {
      ...draftQuote(),
      has_price_changes: true,
      lines: draftQuote().lines.map((line) => ({
        ...line,
        unit_price: "10.00",
        current_unit_price: "12.00",
        price_changed: true,
      })),
    }
    const puts = stubSaved(item)
    const user = userEvent.setup()
    renderQuotes("/quotes/work-1")
    expect(
      await screen.findByText(
        /Editing this draft moves them to the current price/
      )
    ).toBeInTheDocument()
    // Opening the draft changes nothing.
    await settle()
    expect(puts).toHaveLength(0)
    await user.type(screen.getByLabelText("Internal memo"), "Call first")
    await waitFor(() =>
      expect(puts.at(-1)).toMatchObject({
        memo: "September quoteCall first",
        lines: [{ id: "line-1", unit_price: "12.00" }],
      })
    )
    expect(puts.every((body) => JSON.stringify(body).includes('"12.00"'))).toBe(
      true
    )
    expect(
      screen.getByText(/1 line now uses the current price/)
    ).toBeInTheDocument()
  })

  it("keeps an owner's saved price on an edit", async () => {
    const item: SalesWorkItem = {
      ...draftQuote(),
      has_price_changes: true,
      lines: draftQuote().lines.map((line) => ({
        ...line,
        unit_price: "10.00",
        current_unit_price: "12.00",
        price_changed: true,
      })),
    }
    const puts = stubSaved(item)
    const user = userEvent.setup()
    renderQuotes("/quotes/work-1")
    expect(
      await screen.findByText(/acceptance asks which to keep/)
    ).toBeInTheDocument()
    await user.type(screen.getByLabelText("Internal memo"), "Call first")
    await waitFor(() => expect(puts.length).toBeGreaterThan(0))
    expect(puts.at(-1)).toMatchObject({
      lines: [{ id: "line-1", unit_price: "10.00" }],
    })
    expect(screen.queryByText(/now uses the current price/)).toBeNull()
  })

  it.each([
    [403, "forbidden", /Fix what the message describes/],
    [504, "gateway_timeout", /Try again — it won’t be saved twice/],
  ] as const)(
    "explains what Retry sends after a %s autosave failure",
    async (status, code, recovery) => {
      const item = draftQuote()
      vi.stubGlobal(
        "fetch",
        vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
          const url = urlOf(input)
          if (url.endsWith("/api/sales-work/work-1") && init?.method === "PUT")
            return json({ error: { code, message: "Save refused" } }, status)
          if (url.endsWith("/api/sales-work/work-1")) return json(item)
          if (url.endsWith("/api/parties")) return json(customers)
          if (url.endsWith("/api/variants")) return json([cableVariant()])
          if (url.endsWith("/api/catalog/base-units")) return json(baseUnits)
          return json([])
        })
      )
      const user = userEvent.setup()
      renderQuotes("/quotes/work-1")
      await screen.findByLabelText("Unit price (QAR)")
      await user.type(screen.getByLabelText("Internal memo"), "x")
      expect(await screen.findByText(recovery)).toBeInTheDocument()
    }
  )
})

describe("QuoteEditorPage cashier first price", () => {
  it("replaces a cashier's first price when the chosen customer has a configured price", async () => {
    authMock.user = { id: "cashier-1", username: "cashier", role: "cashier" }
    const item: SalesWorkItem = {
      ...unassignedDraft(),
      lines: unassignedDraft().lines.map((line) => ({
        ...line,
        current_unit_price: null,
      })),
    }
    const pricing = stubDeferredPricing(item)
    const user = userEvent.setup()
    renderQuotes("/quotes/work-1")
    const table = await screen.findByRole("table", { name: "Line items" })
    const priceInputs = () =>
      within(table).queryAllByRole("textbox", { name: "Unit price (QAR)" })
    await waitFor(() => expect(priceInputs()).toHaveLength(1))
    await user.clear(priceInputs()[0])
    await user.type(priceInputs()[0], "9")
    await chooseCustomer(user, /Maya Stores/)
    await waitFor(() => expect(pricing.resolves).toHaveLength(1))
    pricing.release("customer-1", "12.50")
    await waitFor(() =>
      expect(pricing.puts.at(-1)).toMatchObject({
        party_id: "customer-1",
        lines: [{ id: "line-1", unit_price: "12.50" }],
      })
    )
    // The configured price is read-only for a cashier.
    expect(priceInputs()).toHaveLength(0)
  })
})

describe("QuoteEditorPage more details and success", () => {
  function stubNew() {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = urlOf(input)
        if (url.endsWith("/api/parties")) return json(customers)
        if (url.endsWith("/api/variants")) return json([cableVariant()])
        if (url.endsWith("/api/catalog/base-units")) return json(baseUnits)
        return json([])
      })
    )
  }

  it("keeps the memo behind More details and waits for content in the preview", async () => {
    stubNew()
    const user = userEvent.setup()
    renderQuotes("/quotes/new")
    const toggle = await screen.findByRole("button", { name: "More details" })
    expect(toggle).toHaveAttribute("aria-expanded", "false")
    expect(screen.queryByLabelText("Internal memo")).not.toBeInTheDocument()
    await user.click(screen.getByRole("tab", { name: "Preview" }))
    expect(
      await screen.findByText("Add a customer and an item to see the quote.")
    ).toBeInTheDocument()
    expect(
      screen.queryByRole("article", { name: "Draft quote preview" })
    ).not.toBeInTheDocument()
    await user.click(screen.getByRole("tab", { name: "Edit" }))
    await user.click(screen.getByRole("button", { name: "More details" }))
    await user.type(await screen.findByLabelText("Internal memo"), "Call first")
    // A held value keeps the section open: collapsing would hide it.
    await user.click(screen.getByRole("button", { name: "More details" }))
    expect(
      screen.getByRole("button", { name: "More details" })
    ).toHaveAttribute("aria-expanded", "true")
    expect(screen.getByLabelText("Internal memo")).toHaveValue("Call first")
    expect(screen.getByLabelText("Internal memo")).toHaveAccessibleDescription(
      "For staff only. Never printed or sent to the customer."
    )
  })

  it("asks for the customer before the quote type", async () => {
    stubNew()
    renderQuotes("/quotes/new")
    const type = await screen.findByLabelText("Type")
    const customer = screen.getByRole("combobox", { name: /Customer/ })
    expect(
      customer.compareDocumentPosition(type) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBe(Node.DOCUMENT_POSITION_FOLLOWING)
  })

  it("opens More details when the saved draft holds a memo", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = urlOf(input)
        if (url.endsWith("/api/sales-work/work-1")) return json(draftQuote())
        if (url.endsWith("/api/parties")) return json(customers)
        if (url.endsWith("/api/variants")) return json([cableVariant()])
        if (url.endsWith("/api/catalog/base-units")) return json(baseUnits)
        return json([])
      })
    )
    renderQuotes("/quotes/work-1")
    expect(
      await screen.findByRole("button", { name: "More details" })
    ).toHaveAttribute("aria-expanded", "true")
    expect(screen.getByLabelText("Internal memo")).toHaveValue(
      "September quote"
    )
  })

  it("stays open after clearing the memo", async () => {
    const item = draftQuote()
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = urlOf(input)
        if (url.endsWith("/api/sales-work/work-1") && init?.method === "PUT") {
          const body = bodyOf(init) as Record<string, unknown>
          return json({ ...item, ...body, version: 3 })
        }
        if (url.endsWith("/api/sales-work/work-1")) return json(item)
        if (url.endsWith("/api/parties")) return json(customers)
        if (url.endsWith("/api/variants")) return json([cableVariant()])
        if (url.endsWith("/api/catalog/base-units")) return json(baseUnits)
        return json([])
      })
    )
    const user = userEvent.setup()
    renderQuotes("/quotes/work-1")
    const toggle = await screen.findByRole("button", { name: "More details" })
    expect(toggle).toHaveAttribute("aria-expanded", "true")
    await user.clear(screen.getByLabelText("Internal memo"))
    // Clearing the value never collapses the section under the cursor.
    expect(toggle).toHaveAttribute("aria-expanded", "true")
    expect(screen.getByLabelText("Internal memo")).toHaveValue("")
  })

  it("ends an issued quotation on the record page with a success alert", async () => {
    const item: SalesWorkItem = {
      ...draftQuote(),
      kind: "quotation",
      work_number: "QT-000001",
    }
    const issued = { ...item, status: "issued", version: 3 } as SalesWorkItem
    // After a real issue the record reads back as issued: returning the
    // draft here would hide the draft-to-record swap this test covers.
    let saved = false
    const puts: unknown[] = []
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = urlOf(input)
        if (url.endsWith("/api/sales-work/work-1/issue")) {
          saved = true
          return json(issued)
        }
        if (url.endsWith("/api/sales-work/work-1")) {
          if (init?.method === "PUT") {
            puts.push(bodyOf(init))
            return json(saved ? issued : item)
          }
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
    await waitFor(() =>
      expect(
        screen.getAllByRole("button", { name: "Send quote" })[0]
      ).toBeEnabled()
    )
    await user.click(screen.getAllByRole("button", { name: "Send quote" })[0])
    const dialog = await screen.findByRole("dialog", {
      name: "Send quote?",
    })
    await user.click(within(dialog).getByRole("button", { name: "Send quote" }))
    // The editor swaps to the record page, which is the "View quote"
    // destination, with a success alert and a New quote next action.
    expect(
      await screen.findByRole("heading", { name: "QT-000001" })
    ).toBeInTheDocument()
    expect(await screen.findByText("Quote sent")).toBeInTheDocument()
    expect(screen.getByRole("link", { name: "New quote" })).toHaveAttribute(
      "href",
      "/quotes/new"
    )
    expect(router.state.location.search).toMatchObject({ done: "issued" })
    // Autosave never fires after the issue: no draft write follows it.
    const putsAfterIssue = puts.length
    await new Promise((resolve) => setTimeout(resolve, 300))
    expect(puts.length).toBe(putsAfterIssue)
    // Dismissing clears the flag but stays on the record page.
    await user.click(screen.getByRole("button", { name: "Dismiss" }))
    await waitFor(() => expect(router.state.location.search).toMatchObject({}))
    expect(screen.queryByText("Quote sent")).not.toBeInTheDocument()
    expect(
      screen.getByRole("heading", { name: "QT-000001" })
    ).toBeInTheDocument()
  })
})
