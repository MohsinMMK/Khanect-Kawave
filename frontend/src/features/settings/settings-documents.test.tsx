import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router"
import { render, screen, waitFor, within } from "@testing-library/react"
import type { ReactNode } from "react"
import userEvent from "@testing-library/user-event"
import { afterEach, describe, expect, it, vi } from "vite-plus/test"

import { keys } from "@/lib/query-keys"
import type { ShopSettings } from "@/lib/types"

import {
  documentSettingsDraft,
  documentSettingsErrors,
  documentSettingsPatch,
  exampleDocumentNumber,
  numberPrefixError,
  quoteValidityError,
} from "./document-settings-model"
import {
  sampleDocumentSource,
  sampleInvoice,
  sampleQuote,
} from "./sample-documents"
import { DocumentSettingsSection } from "./settings-documents"

const settings: ShopSettings = {
  shop_name: "Khanect POS",
  country_code: "QA",
  time_zone: "Asia/Qatar",
  base_currency: "QAR",
  money_scale: 2,
  rounding_mode: "half_up",
  tax_treatment: "not_configured",
  tax_configured: false,
  tax_applied: false,
  tax_status: "not_configured",
  compliance_certified: false,
  not_legal_guidance: true,
  device_cost_method: "specific_identification",
  accessory_cost_method: "moving_weighted_average",
  accessory_cost_policy_status: "provisional",
  allow_retrospective_recosting: false,
  allow_backdated_posting: false,
  business_profile: "electronics",
  capabilities: {
    device_identity: true,
    trade_ins: true,
    warranties: true,
    immediate_services: true,
    delivery: false,
    table_service: false,
    rooms: false,
  },
  warranty_terms_text: "",
  warranty_duration_days: null,
  updated_at: "2026-10-08T00:00:00Z",
  document_template_default: "detailed",
  document_paper_default: "a4",
  configuration_version: 7,
  quote_validity_days: 14,
  invoice_default_notes: "Thank you for your business.",
  quote_default_terms: null,
  payment_details_text: "QNB 1234",
  receipt_footer_text: null,
  return_policy_text: null,
  receipt_shows_reference_notes: false,
  invoice_number_prefix: null,
  quote_number_prefix: "QUO",
  logo: null,
}

const logo = {
  asset_id: "asset-1",
  sha256: "abc123",
  mime: "image/png" as const,
  byte_size: 2048,
  width: 400,
  height: 120,
  uploaded_at: "2026-10-08T00:00:00Z",
}

const json = (value: unknown, status = 200) =>
  new Response(JSON.stringify(value), {
    status,
    headers: { "Content-Type": "application/json" },
  })

type Call = { path: string; method: string; body: Record<string, unknown> }

/** Routes fetch calls; `respond` answers writes, GET returns `current()`. */
function stubFetch(
  respond: (call: Call) => Response,
  current: () => ShopSettings = () => settings
) {
  const calls: Call[] = []
  vi.stubGlobal(
    "fetch",
    vi.fn(async (path: string, options: RequestInit = {}) => {
      const method = options.method ?? "GET"
      if (method === "GET") return json(current())
      const call = {
        path,
        method,
        body: JSON.parse((options.body as string | undefined) ?? "{}"),
      }
      calls.push(call)
      return respond(call)
    })
  )
  return calls
}

async function setup(canEdit = true, initial: ShopSettings = settings) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  client.setQueryData(keys.settings, initial)
  const router = withRouter(
    <QueryClientProvider client={client}>
      <DocumentSettingsSection settings={initial} canEdit={canEdit} />
    </QueryClientProvider>
  )
  await screen.findByRole("heading", { name: "Invoices & quotes" })
  return { client, router, user: userEvent.setup() }
}

/** The section links to Shop profile, so it renders inside a router. */
function withRouter(page: ReactNode) {
  const rootRoute = createRootRoute()
  const router = createRouter({
    routeTree: rootRoute.addChildren([
      createRoute({
        getParentRoute: () => rootRoute,
        path: "/settings/documents",
        component: () => page,
      }),
      createRoute({
        getParentRoute: () => rootRoute,
        path: "/settings/$section",
        component: () => <p>Other settings page</p>,
      }),
    ]),
    history: createMemoryHistory({ initialEntries: ["/settings/documents"] }),
  })
  render(<RouterProvider router={router} />)
  return router
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe("document settings model", () => {
  it("mirrors the server limits", () => {
    expect(quoteValidityError("")).toBeUndefined()
    expect(quoteValidityError("0")).toMatch(/between 1 and 365/)
    expect(quoteValidityError("366")).toMatch(/between 1 and 365/)
    expect(quoteValidityError("1.5")).toMatch(/whole number/)
    expect(quoteValidityError("365")).toBeUndefined()
    expect(numberPrefixError("INV")).toBeUndefined()
    expect(numberPrefixError("inv-2026")).toBeUndefined()
    expect(numberPrefixError("A")).toBeUndefined()
    expect(numberPrefixError("-INV")).toMatch(/single hyphens/)
    expect(numberPrefixError("INV-")).toMatch(/single hyphens/)
    expect(numberPrefixError("IN--V")).toMatch(/single hyphens/)
    expect(numberPrefixError("INV_1")).toMatch(/single hyphens/)
    expect(numberPrefixError("ABCDEFGHIJKLM")).toMatch(/at most 12/)
    const draft = documentSettingsDraft(settings)
    expect(
      documentSettingsErrors({
        ...draft,
        receipt_footer_text: "é".repeat(501),
        payment_details_text: "Bank\u0007",
        return_policy_text: "Line one\n\tLine two",
      })
    ).toEqual({
      receipt_footer_text: "Footer message must be 500 characters or fewer.",
      payment_details_text:
        "Payment details can contain line breaks and tabs but no other control characters.",
    })
    // Characters, not UTF-16 units: 500 emoji fit the 500 limit.
    expect(
      documentSettingsErrors({
        ...draft,
        receipt_footer_text: "🙂".repeat(500),
      })
    ).toEqual({})
  })

  it("sends only changed fields, clearing blanks and uppercasing prefixes, and shows example numbers in the server's format", () => {
    const draft = {
      ...documentSettingsDraft(settings),
      quote_validity_days: "30",
      invoice_default_notes: "   ",
      invoice_number_prefix: "inv",
      quote_number_prefix: "QUO",
      payment_details_text: "QNB 1234  ",
      document_paper_default: "thermal" as const,
    }
    expect(documentSettingsPatch(draft, settings, 7)).toEqual({
      expected_version: 7,
      quote_validity_days: 30,
      invoice_default_notes: null,
      invoice_number_prefix: "INV",
      document_paper_default: "thermal",
    })

    // Example numbers follow the server's format.
    expect(exampleDocumentNumber("invoice", "inv")).toBe("INV-00000042")
    expect(exampleDocumentNumber("invoice", "")).toBe("KW-SI-00000042")
    expect(exampleDocumentNumber("quote", "QUO")).toBe("QUO-000042")
    expect(exampleDocumentNumber("quote", "")).toBe("QT-000042")
  })
})

describe("DocumentSettingsSection", () => {
  it("saves only the changed fields with the version through one save bar", async () => {
    const calls = stubFetch(({ body }) =>
      json({
        ...settings,
        ...body,
        expected_version: undefined,
        configuration_version: 8,
      })
    )
    const { client, user } = await setup()
    expect(screen.getByLabelText("Quote validity (days)")).toHaveValue("14")
    expect(
      screen.getByLabelText("Default invoice notes (shown to customer)")
    ).toHaveValue("Thank you for your business.")
    expect(screen.getByLabelText("Quote number start")).toHaveValue("QUO")
    expect(screen.getByText("QUO-000042")).toBeInTheDocument()
    expect(screen.getByText("KW-SI-00000042")).toBeInTheDocument()
    // Nothing to save yet: the save bar stays closed.
    expect(screen.queryByRole("button", { name: "Save" })).toBeNull()

    await user.type(screen.getByLabelText("Invoice number start"), "inv")
    expect(screen.getByLabelText("Invoice number start")).toHaveValue("INV")
    expect(screen.getByText("INV-00000042")).toBeInTheDocument()
    await user.type(
      screen.getByLabelText("Bank and payment details"),
      "{Enter}IBAN QA00"
    )
    await user.click(
      screen.getByRole("switch", {
        name: "Show customer order number and notes on simple receipts",
      })
    )
    expect(screen.getByText("3 unsaved changes")).toBeInTheDocument()
    expect(screen.getAllByRole("button", { name: "Save" })).toHaveLength(1)
    await user.click(screen.getByRole("button", { name: "Save" }))

    await screen.findByText(/Invoices & quotes settings saved/)
    expect(calls).toHaveLength(1)
    expect(calls[0]).toEqual({
      path: "/api/settings/documents",
      method: "PATCH",
      body: {
        expected_version: 7,
        invoice_number_prefix: "INV",
        payment_details_text: "QNB 1234\nIBAN QA00",
        receipt_shows_reference_notes: true,
      },
    })
    expect(
      client.getQueryData<ShopSettings>(keys.settings)?.configuration_version
    ).toBe(8)
    expect(screen.queryByRole("button", { name: "Save" })).toBeNull()
  })

  it("hides the document look on a server without appearance_default", async () => {
    stubFetch(() => json(settings))
    await setup()
    expect(screen.queryByRole("radiogroup", { name: "Layout" })).toBeNull()
    expect(documentSettingsDraft(settings).appearance_default).toBeNull()
    expect(
      documentSettingsPatch(
        {
          ...documentSettingsDraft(settings),
          appearance_default: {
            layout: "split",
            accent: "#2a6fdb",
            spacing: "tight",
            show_logo: true,
            show_line_details: true,
            show_discount: true,
            show_terms: true,
          },
        },
        settings,
        7
      )
    ).toEqual({ expected_version: 7 })
  })

  it("edits and saves the shop's default document look when the server keeps one", async () => {
    const look = {
      layout: "classic",
      accent: "#171717",
      spacing: "roomy",
      show_logo: true,
      show_line_details: true,
      show_discount: true,
      show_terms: true,
    }
    const withLook = { ...settings, appearance_default: look } as ShopSettings
    const calls = stubFetch(
      ({ body }) => json({ ...withLook, ...body, configuration_version: 8 }),
      () => withLook
    )
    // The spacing control measures its chosen segment; jsdom has no observer.
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      }
    )
    const { user } = await setup(true, withLook)
    const layout = screen.getByRole("radiogroup", { name: "Layout" })
    expect(within(layout).getByRole("radio", { name: "Classic" })).toBeChecked()
    await user.click(within(layout).getByRole("radio", { name: "Ledger" }))
    await user.click(screen.getByRole("radio", { name: "Blue" }))
    await user.click(screen.getByRole("button", { name: "Tight" }))
    await user.click(screen.getByRole("button", { name: "Discount" }))
    expect(screen.getByText("1 unsaved change")).toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Save" }))
    await waitFor(() => expect(calls).toHaveLength(1))
    expect(calls[0]?.body).toEqual({
      expected_version: 7,
      appearance_default: {
        ...look,
        layout: "ledger",
        accent: "#2a6fdb",
        spacing: "tight",
        show_discount: false,
      },
    })
  })

  it("discards every unsaved change at once, then saves the default style and paper chosen in Look", async () => {
    const calls = stubFetch(({ body }) =>
      json({ ...settings, ...body, configuration_version: 8 })
    )
    const { user } = await setup()
    const notes = screen.getByLabelText(
      "Default invoice notes (shown to customer)"
    )
    await user.clear(notes)
    await user.type(notes, "Changed")
    await user.type(screen.getByLabelText("Quote number start"), "X")
    expect(screen.getByText("2 unsaved changes")).toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Discard" }))
    expect(notes).toHaveValue("Thank you for your business.")
    expect(screen.getByLabelText("Quote number start")).toHaveValue("QUO")
    expect(screen.queryByRole("button", { name: "Save" })).toBeNull()
    expect(calls).toHaveLength(0)

    const style = screen.getByRole("group", { name: "Default style" })
    const paper = screen.getByRole("group", { name: "Default paper" })
    await user.click(
      within(style).getByRole("button", { name: "Simple receipt" })
    )
    await user.click(within(paper).getByRole("button", { name: "80 mm" }))
    expect(screen.getByText("2 unsaved changes")).toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Save" }))
    await waitFor(() => expect(calls).toHaveLength(1))
    expect(calls[0]?.body).toEqual({
      expected_version: 7,
      document_template_default: "simple",
      document_paper_default: "thermal",
    })
  })

  it("blocks invalid values with messages that mirror the server", async () => {
    const calls = stubFetch(() => json(settings))
    const { user } = await setup()
    const validity = screen.getByLabelText("Quote validity (days)")
    await user.clear(validity)
    await user.type(validity, "400")
    expect(
      screen.getByText("Quote validity must be between 1 and 365 days.")
    ).toBeInTheDocument()
    await user.type(screen.getByLabelText("Quote number start"), "--")
    expect(
      screen.getByText(/Use letters A–Z, digits and single hyphens/)
    ).toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Save" }))
    expect(calls).toHaveLength(0)
    expect(validity).toHaveFocus()
  })

  it("keeps edits after a version conflict and compares with the latest saved values", async () => {
    let current = settings
    const calls = stubFetch(
      () =>
        calls.length === 1
          ? json(
              {
                error: {
                  code: "version_conflict",
                  message: "Settings changed. Reload and review.",
                },
              },
              409
            )
          : json({ ...current, configuration_version: 9 }),
      () => current
    )
    const { user } = await setup()
    const notes = screen.getByLabelText(
      "Default invoice notes (shown to customer)"
    )
    await user.clear(notes)
    await user.type(notes, "Mine")
    await user.click(screen.getByRole("button", { name: "Save" }))
    expect(
      await screen.findByText(/Someone saved these settings after you/)
    ).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled()
    // They also changed a field this person never touched.
    current = {
      ...settings,
      invoice_default_notes: "Theirs",
      receipt_footer_text: "Their footer",
      configuration_version: 8,
    }
    await user.click(
      screen.getByRole("button", { name: "Load latest settings" })
    )
    await screen.findByText("Currently saved: Theirs")
    expect(notes).toHaveValue("Mine")
    // The untouched field takes their value instead of reverting it.
    expect(screen.getByLabelText("Footer message")).toHaveValue("Their footer")
    expect(screen.getByText("1 unsaved change")).toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Save" }))
    await waitFor(() => expect(calls).toHaveLength(2))
    expect(calls[1]?.body).toEqual({
      expected_version: 8,
      invoice_default_notes: "Mine",
    })
  })

  it("says the outcome is unknown when the server fails", async () => {
    stubFetch(() => json({ error: { code: "internal", message: "Boom" } }, 500))
    const { user } = await setup()
    await user.type(screen.getByLabelText("Footer message"), "Thanks")
    await user.click(screen.getByRole("button", { name: "Save" }))
    expect(
      await screen.findByText(/We couldn't confirm the save/)
    ).toBeInTheDocument()
    expect(screen.getByLabelText("Footer message")).toHaveValue("Thanks")
  })

  it("shows saved values read-only for other roles", async () => {
    const fetch = vi.fn()
    vi.stubGlobal("fetch", fetch)
    await setup(false, { ...settings, logo })
    expect(screen.getByText("View only")).toBeInTheDocument()
    expect(screen.getByLabelText("Quote validity (days)")).toBeDisabled()
    expect(screen.getByLabelText("Invoice number start")).toBeDisabled()
    expect(screen.queryByRole("button", { name: "Save" })).toBeNull()
    expect(screen.queryByAltText("Current logo")).toBeNull()
    expect(fetch).not.toHaveBeenCalled()
  })

  it("points to Shop profile for the logo and shows the example in tabs, drawn from unsaved values", async () => {
    stubFetch(() => json(settings))
    const { router, user } = await setup(true, { ...settings, logo })
    // No logo card here: logo, name and contact details live in Shop profile.
    expect(
      await screen.findByRole("link", { name: "Logo and shop details" })
    ).toHaveAttribute("href", "/settings/shop")
    expect(screen.queryByLabelText("Choose an image")).toBeNull()
    expect(screen.queryByRole("button", { name: "Remove logo" })).toBeNull()

    const tabs = screen.getByRole("tablist", { name: "Settings or preview" })
    const settingsTab = within(tabs).getByRole("tab", { name: "Settings" })
    expect(settingsTab).toHaveAttribute("aria-selected", "true")
    expect(screen.queryByRole("region", { name: "Example invoice" })).toBeNull()

    await user.type(screen.getByLabelText("Invoice number start"), "inv")
    const payment = screen.getByLabelText("Bank and payment details")
    await user.clear(payment)
    await user.type(payment, "IBAN QA58 DOHB 0001")

    await user.click(within(tabs).getByRole("tab", { name: "Preview" }))
    const paper = await screen.findByRole("region", {
      name: "Example invoice",
    })
    expect(
      screen.getByText(/Issued documents keep the look they were issued with/)
    ).toBeInTheDocument()
    expect(within(paper).getAllByText("Khanect POS").length).toBeGreaterThan(0)
    expect(within(paper).getAllByText(/INV-00000042/).length).toBeGreaterThan(0)
    expect(within(paper).getByText(/IBAN QA58 DOHB 0001/)).toBeInTheDocument()
    expect(within(paper).queryByText(/QNB 1234/)).toBeNull()
    // Unsaved: the example changed, the save bar still offers Save.
    expect(screen.getByText("2 unsaved changes")).toBeInTheDocument()

    // The example switches between the invoice and the quote.
    const style = screen.getByRole("group", { name: "Style" })
    await user.click(screen.getByRole("button", { name: "Quote" }))
    const quote = await screen.findByRole("region", {
      name: "Example quote",
    })
    expect(within(quote).getAllByText(/QUO-000042/).length).toBeGreaterThan(0)
    expect(screen.queryByRole("region", { name: "Example invoice" })).toBeNull()
    expect(screen.getByText("Quotes have one style.")).toBeInTheDocument()
    for (const button of within(style).getAllByRole("button"))
      expect(button).toBeDisabled()
    await user.click(screen.getByRole("button", { name: "Invoice" }))
    expect(
      await screen.findByRole("region", { name: "Example invoice" })
    ).toBeInTheDocument()

    await user.click(within(tabs).getByRole("tab", { name: "Settings" }))
    expect(screen.getByLabelText("Quote validity (days)")).toBeVisible()
    expect(router.state.location.pathname).toBe("/settings/documents")
  })

  it("draws the example in the shop's currency and decimals", () => {
    const kuwait = sampleDocumentSource({
      ...settings,
      country_code: "KW",
      base_currency: "KWD",
      money_scale: 3,
    })
    const invoice = sampleInvoice(kuwait, 0)
    expect(invoice.currency).toBe("KWD")
    expect(invoice.render_document?.currency).toBe("KWD")
    expect(invoice.render_document?.amounts.total).toBe("1452.000")
    expect(invoice.render_document?.customer?.address).not.toMatch(/Doha/)

    const japan = sampleDocumentSource({
      ...settings,
      country_code: "JP",
      base_currency: "JPY",
      money_scale: 0,
      business_profile: "general_retail",
    })
    const quote = sampleQuote(japan, 0)
    expect(quote.snapshot.currency).toBe("JPY")
    // 4 × 39 + 2 × 95 + 1 × 120: whole yen, amount = quantity × price.
    expect(quote.snapshot.net).toBe("466")
    expect(quote.snapshot.lines[0]?.unit_price).toBe("39")
    expect(quote.snapshot.lines[0]?.net).toBe("156")
  })
})
