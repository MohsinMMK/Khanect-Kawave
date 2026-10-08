import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, describe, expect, it, vi } from "vite-plus/test"
import { BusinessProfileSection } from "./business-profile"
import type { BusinessConfiguration } from "@/lib/business-configuration"
const configuration: BusinessConfiguration = {
  business_id: "business-a",
  settings: {
    shop_name: "A shop",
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
    accessory_cost_method: "moving_average",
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
    updated_at: "2026-10-02T00:00:00Z",
    business_address: null,
    business_phone: null,
    business_email: null,
    document_template_default: "simple",
    document_paper_default: "a4",
    configuration_version: 3,
    onboarding_completed_at: null,
  },
}
const json = (value: unknown, status = 200) =>
  new Response(JSON.stringify(value), { status })
function setup(onboarding = false, canConfigure = true) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  render(
    <QueryClientProvider client={client}>
      <BusinessProfileSection
        canConfigure={canConfigure}
        onboarding={onboarding}
      />
    </QueryClientProvider>
  )
}
afterEach(() => vi.unstubAllGlobals())
describe("saved business configuration", () => {
  it("points to Invoices & quotes for document defaults inside Settings", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => json(configuration))
    )
    const open = vi.fn()
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    render(
      <QueryClientProvider client={client}>
        <BusinessProfileSection canConfigure onOpenDocumentSettings={open} />
      </QueryClientProvider>
    )
    const user = userEvent.setup()
    await user.click(
      await screen.findByRole("button", { name: "Invoices & quotes" })
    )
    expect(open).toHaveBeenCalledOnce()
    expect(screen.queryByLabelText("Default document style")).toBeNull()
    expect(screen.queryByLabelText("Default paper")).toBeNull()
  })
  it("does not request configuration without the admin capability", () => {
    const fetch = vi.fn()
    vi.stubGlobal("fetch", fetch)
    setup(false, false)
    expect(screen.getByText("Business admin required")).toBeInTheDocument()
    expect(fetch).not.toHaveBeenCalled()
  })
  it("saves exact versioned fields with optional email and a server completion marker", async () => {
    const bodies: Record<string, unknown>[] = []
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_path: string, options: RequestInit) => {
        if (options.method === "GET") return json(configuration)
        const body = JSON.parse(options.body as string)
        bodies.push(body)
        return json({
          ...configuration,
          settings: {
            ...configuration.settings,
            ...body.settings,
            configuration_version: 4,
            onboarding_completed_at: "2026-10-02T01:00:00Z",
          },
        })
      })
    )
    setup(true)
    const user = userEvent.setup()
    await user.clear(await screen.findByLabelText("Business name"))
    await user.type(screen.getByLabelText("Business name"), "A business")
    await user.selectOptions(
      screen.getByLabelText("Default document style"),
      "detailed"
    )
    await user.click(
      screen.getByRole("button", { name: "Save and complete business setup" })
    )
    await screen.findByText(/Business profile saved and setup marked complete/)
    expect(bodies).toHaveLength(1)
    expect(bodies[0]).toMatchObject({
      expected_version: 3,
      idempotency_key: expect.any(String),
      settings: {
        shop_name: "A business",
        business_email: "",
        document_template_default: "detailed",
      },
    })
  })
  it("retains proposed fields on conflict until the latest saved version is explicitly reviewed", async () => {
    let current = configuration
    const bodies: Record<string, unknown>[] = []
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_path: string, options: RequestInit) => {
        if (options.method === "GET") return json(current)
        bodies.push(JSON.parse(options.body as string))
        return json(
          {
            error: {
              code: "version_conflict",
              message: "Changed",
              details: { current_version: 4 },
            },
          },
          409
        )
      })
    )
    setup()
    const user = userEvent.setup()
    await user.clear(await screen.findByLabelText("Business name"))
    await user.type(screen.getByLabelText("Business name"), "Proposed business")
    await user.click(
      screen.getByRole("button", { name: "Save business profile" })
    )
    await screen.findByRole("button", {
      name: "Load latest profile for review",
    })
    expect(screen.getByLabelText("Business name")).toHaveValue(
      "Proposed business"
    )
    expect(
      screen.getByRole("button", { name: "Save business profile" })
    ).toBeDisabled()
    current = {
      ...configuration,
      settings: {
        ...configuration.settings,
        shop_name: "Other admin's name",
        configuration_version: 4,
      },
    }
    await user.click(
      screen.getByRole("button", { name: "Load latest profile for review" })
    )
    await screen.findByText("Currently saved: Other admin's name")
    expect(screen.getByLabelText("Business name")).toHaveValue(
      "Proposed business"
    )
    await user.click(
      screen.getByRole("button", { name: "Save business profile" })
    )
    await screen.findByRole("button", {
      name: "Load latest profile for review",
    })
    expect(bodies[1]?.expected_version).toBe(4)
    expect(bodies[1]?.idempotency_key).not.toBe(bodies[0]?.idempotency_key)
  })
  it("retries an uncertain write with the original body and frozen fields", async () => {
    const bodies: string[] = []
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_path: string, options: RequestInit) => {
        if (options.method === "GET") return json(configuration)
        bodies.push(options.body as string)
        if (bodies.length === 1) throw new TypeError("lost response")
        return json({
          ...configuration,
          settings: { ...configuration.settings, configuration_version: 4 },
        })
      })
    )
    setup()
    const user = userEvent.setup()
    await screen.findByLabelText("Business name")
    await user.click(
      screen.getByRole("button", { name: "Save business profile" })
    )
    await screen.findByRole("button", {
      name: "Retry the same profile request",
    })
    expect(screen.getByLabelText("Business name")).toBeDisabled()
    await user.click(
      screen.getByRole("button", { name: "Retry the same profile request" })
    )
    await screen.findByText(/Business profile saved. Previously issued/)
    expect(bodies[1]).toBe(bodies[0])
  })
})
