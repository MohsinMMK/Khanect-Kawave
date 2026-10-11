import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, describe, expect, it, vi } from "vite-plus/test"

import { keys } from "@/lib/query-keys"
import type { ShopSettings } from "@/lib/types"

import {
  documentSettingsDraft,
  documentSettingsErrors,
  documentSettingsPatch,
  exampleDocumentNumber,
  logoFileError,
  numberPrefixError,
  quoteValidityError,
} from "./document-settings-model"
import { DocumentSettingsSection } from "./settings-documents"

const settings: ShopSettings = {
  shop_name: "Khanect POS",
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

function setup(canEdit = true, initial: ShopSettings = settings) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  client.setQueryData(keys.settings, initial)
  render(
    <QueryClientProvider client={client}>
      <DocumentSettingsSection settings={initial} canEdit={canEdit} />
    </QueryClientProvider>
  )
  return { client, user: userEvent.setup() }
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

  it("sends only changed fields, clearing blanks and uppercasing prefixes", () => {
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
  })

  it("shows example numbers in the server's format", () => {
    expect(exampleDocumentNumber("invoice", "inv")).toBe("INV-00000042")
    expect(exampleDocumentNumber("invoice", "")).toBe("KW-SI-00000042")
    expect(exampleDocumentNumber("quote", "QUO")).toBe("QUO-000042")
    expect(exampleDocumentNumber("quote", "")).toBe("QT-000042")
  })

  it("pre-checks logo type and size", () => {
    expect(logoFileError({ type: "image/svg+xml", size: 10 })).toMatch(
      /PNG, JPEG or WebP/
    )
    expect(logoFileError({ type: "image/png", size: 256 * 1024 + 1 })).toMatch(
      /256 KB or smaller/
    )
    expect(logoFileError({ type: "image/webp", size: 256 * 1024 })).toBe(
      undefined
    )
  })
})

describe("DocumentSettingsSection", () => {
  it("loads saved values and saves only the changed fields with the version", async () => {
    const calls = stubFetch(({ body }) =>
      json({
        ...settings,
        ...body,
        expected_version: undefined,
        configuration_version: 8,
      })
    )
    const { client, user } = setup()
    expect(screen.getByLabelText("Quote validity (days)")).toHaveValue("14")
    expect(
      screen.getByLabelText("Default invoice notes (shown to customer)")
    ).toHaveValue("Thank you for your business.")
    await user.click(screen.getByRole("button", { name: "Document numbers" }))
    expect(screen.getByLabelText("Quote number start")).toHaveValue("QUO")
    expect(screen.getByText("QUO-000042")).toBeInTheDocument()
    expect(screen.getByText("KW-SI-00000042")).toBeInTheDocument()
    const save = screen.getByRole("button", {
      name: "Save invoice & quote settings",
    })
    expect(save).toBeDisabled()

    await user.type(screen.getByLabelText("Invoice number start"), "inv")
    expect(screen.getByLabelText("Invoice number start")).toHaveValue("INV")
    expect(screen.getByText("INV-00000042")).toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Payment details" }))
    await user.type(
      screen.getByLabelText("Payment details printed on invoices"),
      "{Enter}IBAN QA00"
    )
    await user.click(screen.getByRole("button", { name: "Receipt" }))
    await user.click(
      screen.getByRole("switch", {
        name: "Show customer reference and notes on simple receipts",
      })
    )
    expect(screen.getByText("3 unsaved changes.")).toBeInTheDocument()
    await user.click(save)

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
    expect(screen.getByText("No unsaved changes.")).toBeInTheDocument()
  })

  it("blocks invalid values with messages that mirror the server", async () => {
    const calls = stubFetch(() => json(settings))
    const { user } = setup()
    const validity = screen.getByLabelText("Quote validity (days)")
    await user.clear(validity)
    await user.type(validity, "400")
    expect(
      screen.getByText("Quote validity must be between 1 and 365 days.")
    ).toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Document numbers" }))
    await user.type(screen.getByLabelText("Quote number start"), "--")
    expect(
      screen.getByText(/Use letters A–Z, digits and single hyphens/)
    ).toBeInTheDocument()
    await user.click(
      screen.getByRole("button", { name: "Save invoice & quote settings" })
    )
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
    const { user } = setup()
    const notes = screen.getByLabelText(
      "Default invoice notes (shown to customer)"
    )
    await user.clear(notes)
    await user.type(notes, "Mine")
    await user.click(
      screen.getByRole("button", { name: "Save invoice & quote settings" })
    )
    expect(
      await screen.findByText("Settings changed elsewhere")
    ).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "Save invoice & quote settings" })
    ).toBeDisabled()
    current = {
      ...settings,
      invoice_default_notes: "Theirs",
      configuration_version: 8,
    }
    await user.click(
      screen.getByRole("button", { name: "Load latest settings" })
    )
    await screen.findByText("Currently saved: Theirs")
    expect(notes).toHaveValue("Mine")
    await user.click(
      screen.getByRole("button", { name: "Save invoice & quote settings" })
    )
    await waitFor(() => expect(calls).toHaveLength(2))
    expect(calls[1]?.body).toEqual({
      expected_version: 8,
      invoice_default_notes: "Mine",
    })
  })

  it("shows saved values read-only for other roles", async () => {
    const fetch = vi.fn()
    vi.stubGlobal("fetch", fetch)
    setup(false, { ...settings, logo })
    const user = userEvent.setup()
    expect(screen.getByText("View only")).toBeInTheDocument()
    expect(screen.getByLabelText("Quote validity (days)")).toBeDisabled()
    await user.click(screen.getByRole("button", { name: "Document numbers" }))
    expect(screen.getByLabelText("Invoice number start")).toBeDisabled()
    expect(
      screen.queryByRole("button", { name: "Save invoice & quote settings" })
    ).not.toBeInTheDocument()
    expect(screen.queryByLabelText(/Replace with another image/)).toBeNull()
    expect(screen.getByAltText("Current logo")).toHaveAttribute(
      "src",
      "/api/settings/logo?v=abc123"
    )
    expect(fetch).not.toHaveBeenCalled()
  })

  it("pre-checks, previews and uploads a logo with the settings version", async () => {
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:preview")
    const revoke = vi.spyOn(URL, "revokeObjectURL").mockReturnValue(undefined)
    const calls = stubFetch(() =>
      json({ ...settings, logo, configuration_version: 8 })
    )
    const { user } = setup()
    const input = screen.getByLabelText("Choose an image")
    await user.upload(
      input,
      new File([new Uint8Array(300 * 1024)], "big.png", { type: "image/png" })
    )
    expect(
      screen.getByText(/The logo must be 256 KB or smaller/)
    ).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "Upload logo" })).toBeNull()

    await user.upload(
      input,
      new File([new Uint8Array([137, 80, 78, 71])], "logo.png", {
        type: "image/png",
      })
    )
    expect(screen.getByAltText("New logo preview")).toHaveAttribute(
      "src",
      "blob:preview"
    )
    await user.click(screen.getByRole("button", { name: "Upload logo" }))
    await waitFor(() => expect(calls).toHaveLength(1))
    expect(calls[0]).toEqual({
      path: "/api/settings/logo",
      method: "POST",
      body: {
        expected_version: 7,
        logo_base64: "iVBORw==",
        logo_mime: "image/png",
      },
    })
    expect(await screen.findByAltText("Current logo")).toHaveAttribute(
      "src",
      "/api/settings/logo?v=abc123"
    )
    expect(revoke).toHaveBeenCalledWith("blob:preview")
  })

  it("removes the logo only after confirmation", async () => {
    const calls = stubFetch(() =>
      json({ ...settings, logo: null, configuration_version: 8 })
    )
    const { user } = setup(true, { ...settings, logo })
    await user.click(screen.getByRole("button", { name: "Remove logo" }))
    const dialog = await screen.findByRole("alertdialog")
    expect(
      within(dialog).getByText(/already saved or sent keep their logo/)
    ).toBeInTheDocument()
    await user.click(within(dialog).getByRole("button", { name: "Keep logo" }))
    expect(calls).toHaveLength(0)
    await user.click(screen.getByRole("button", { name: "Remove logo" }))
    await user.click(
      within(await screen.findByRole("alertdialog")).getByRole("button", {
        name: "Remove logo",
      })
    )
    await waitFor(() => expect(calls).toHaveLength(1))
    expect(calls[0]).toEqual({
      path: "/api/settings/logo",
      method: "DELETE",
      body: { expected_version: 7 },
    })
    expect(
      await screen.findByText(/No logo. Documents show the shop name only/)
    ).toBeInTheDocument()
  })

  it("collapses Payment, Receipt and Numbering until they hold a change or an error", async () => {
    stubFetch(() => json(settings))
    const { user } = setup()
    expect(
      screen.queryByLabelText("Payment details printed on invoices")
    ).toBeNull()
    expect(screen.queryByLabelText("Footer message")).toBeNull()
    expect(screen.queryByLabelText("Invoice number start")).toBeNull()

    await user.click(screen.getByRole("button", { name: "Payment details" }))
    const payment = screen.getByLabelText("Payment details printed on invoices")
    await user.type(payment, "Extra line")
    // An unsaved change keeps its group expanded: collapsing is refused.
    await user.click(screen.getByRole("button", { name: "Payment details" }))
    expect(
      screen.getByLabelText("Payment details printed on invoices")
    ).toBeVisible()

    await user.click(screen.getByRole("button", { name: "Document numbers" }))
    await user.type(screen.getByLabelText("Quote number start"), "--")
    // A validation error keeps its group expanded as well.
    await user.click(screen.getByRole("button", { name: "Document numbers" }))
    expect(screen.getByLabelText("Quote number start")).toBeVisible()
    expect(
      screen.getByText(/Use letters A–Z, digits and single hyphens/)
    ).toBeInTheDocument()
  })
})
