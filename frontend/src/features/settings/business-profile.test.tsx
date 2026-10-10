import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import {
  createMemoryHistory,
  createRootRouteWithContext,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from "@tanstack/react-router"
import { render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import type { ReactNode } from "react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test"
import { BusinessProfileSection } from "./business-profile"
import type { BusinessConfiguration } from "@/lib/business-configuration"
import { sessionRuntime } from "@/lib/session-runtime"
import type { RouterContext } from "@/routes/__root"

const sessionUser = {
  id: "owner",
  username: "owner",
  role: "owner" as const,
  current_business: {
    business_id: "business-a",
    display_name: "A shop",
  },
}

function sessionReads() {
  const impl = globalThis.fetch as unknown as {
    mock?: { calls: unknown[][] }
  }
  return (impl.mock?.calls ?? []).filter(([input]) =>
    String(input).includes("/api/auth/me")
  ).length
}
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

function renderProfile(node: ReactNode) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  const rootRoute = createRootRouteWithContext<RouterContext>()({
    component: () => (
      <QueryClientProvider client={client}>
        <Outlet />
      </QueryClientProvider>
    ),
  })
  const indexRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: "/",
    component: () => node,
  })
  const router = createRouter({
    routeTree: rootRoute.addChildren([indexRoute]),
    history: createMemoryHistory({ initialEntries: ["/"] }),
    context: {
      queryClient: client,
      authQueryClient: client,
      authUser: null,
    },
  })
  return render(<RouterProvider router={router} />)
}

function setup(onboarding = false, canConfigure = true) {
  renderProfile(
    <BusinessProfileSection
      canConfigure={canConfigure}
      onboarding={onboarding}
    />
  )
}
afterEach(() => {
  vi.unstubAllGlobals()
  sessionRuntime.adopt(null, true)
})
beforeEach(() => {
  sessionRuntime.adopt(sessionUser, true)
})
describe("saved business configuration", () => {
  it("points to Invoices & quotes for document defaults inside Settings", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => json(configuration))
    )
    const open = vi.fn()
    renderProfile(
      <BusinessProfileSection canConfigure onOpenDocumentSettings={open} />
    )
    const user = userEvent.setup()
    await user.click(
      await screen.findByRole("button", { name: "Invoices & quotes" })
    )
    expect(open).toHaveBeenCalledOnce()
    expect(screen.queryByLabelText("Default document style")).toBeNull()
    expect(screen.queryByLabelText("Default paper")).toBeNull()
  })
  it("does not request configuration without the admin capability", async () => {
    const fetch = vi.fn()
    vi.stubGlobal("fetch", fetch)
    setup(false, false)
    expect(
      await screen.findByText("Business admin required")
    ).toBeInTheDocument()
    expect(fetch).not.toHaveBeenCalled()
  })
  it("saves exact versioned fields with optional email and a server completion marker", async () => {
    const bodies: Record<string, unknown>[] = []
    vi.stubGlobal(
      "fetch",
      vi.fn(async (path: string, options: RequestInit) => {
        if (String(path).includes("/api/auth/me")) return json(sessionUser)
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
    await waitFor(() => expect(sessionReads()).toBe(1))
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
      vi.fn(async (path: string, options: RequestInit) => {
        if (String(path).includes("/api/auth/me")) return json(sessionUser)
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
    await waitFor(() => expect(sessionReads()).toBe(1))
  })
  it("retries an uncertain write with the original body and frozen fields", async () => {
    const bodies: string[] = []
    vi.stubGlobal(
      "fetch",
      vi.fn(async (path: string, options: RequestInit) => {
        if (String(path).includes("/api/auth/me")) return json(sessionUser)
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
    expect(sessionReads()).toBe(0)
  })
})

describe("settings business profile cards", () => {
  function setupCards() {
    const bodies: Record<string, unknown>[] = []
    let settings = configuration.settings
    vi.stubGlobal(
      "fetch",
      vi.fn(async (path: string, options: RequestInit) => {
        if (String(path).includes("/api/auth/me")) return json(sessionUser)
        if (options.method === "GET")
          return json({ ...configuration, settings })
        const body = JSON.parse(options.body as string) as {
          expected_version: number
          settings: Record<string, unknown>
        }
        bodies.push(body)
        settings = {
          ...settings,
          ...body.settings,
          configuration_version: 4,
        }
        return json({ ...configuration, settings })
      })
    )
    renderProfile(
      <BusinessProfileSection canConfigure onOpenDocumentSettings={() => {}} />
    )
    return { bodies, user: userEvent.setup() }
  }

  it("saves the name and contact cards separately with only their fields", async () => {
    const { bodies, user } = setupCards()
    const name = await screen.findByLabelText("Business name")
    expect(
      screen.getByRole("button", { name: "Save business name" })
    ).toBeDisabled()

    await user.clear(name)
    await user.type(name, "New business name")
    await user.click(screen.getByRole("button", { name: "Save business name" }))
    await screen.findByText(
      /Business profile saved. Previously issued documents/
    )
    await waitFor(() => expect(sessionReads()).toBe(1))
    expect(bodies).toHaveLength(1)
    expect(bodies[0]).toMatchObject({
      expected_version: 3,
      idempotency_key: expect.any(String),
      settings: { shop_name: "New business name" },
    })
    expect(Object.keys(bodies[0].settings as object).sort()).toEqual([
      "shop_name",
    ])

    const phone = screen.getByLabelText("Business phone (optional)")
    await user.type(phone, "+974 4400 0000")
    await user.click(
      screen.getByRole("button", { name: "Save contact details" })
    )
    await waitFor(() => expect(bodies).toHaveLength(2))
    expect(bodies[1]).toMatchObject({
      expected_version: 4,
      idempotency_key: expect.any(String),
      settings: { business_phone: "+974 4400 0000" },
    })
    expect(Object.keys(bodies[1].settings as object).sort()).toEqual([
      "business_phone",
    ])
    expect(sessionReads()).toBe(1)
  })

  it("rejects business names longer than 120 bytes before sending", async () => {
    const { bodies, user } = setupCards()
    const name = await screen.findByLabelText("Business name")
    // 41 Arabic presentation letters encode as 123 UTF-8 bytes.
    await user.clear(name)
    await user.type(name, "ﻡ".repeat(41))
    await user.click(screen.getByRole("button", { name: "Save business name" }))
    expect(
      screen.getByText(
        "Use a shorter name: up to 120 English letters or about 60 Arabic letters."
      )
    ).toBeInTheDocument()
    expect(bodies).toHaveLength(0)
    expect(sessionReads()).toBe(0)
  })

  it("retries the identical uncertain name command after a reload made the draft match", async () => {
    let current = configuration
    const bodies: string[] = []
    vi.stubGlobal(
      "fetch",
      vi.fn(async (path: string, options: RequestInit) => {
        if (String(path).includes("/api/auth/me")) return json(sessionUser)
        if (options.method === "GET") return json(current)
        bodies.push(options.body as string)
        // First name save loses its response; the contact save conflicts.
        if (bodies.length === 1) throw new TypeError("lost response")
        if (bodies.length === 2)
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
        const retry = JSON.parse(bodies[bodies.length - 1]) as {
          settings: Record<string, unknown>
        }
        return json({
          ...configuration,
          settings: {
            ...configuration.settings,
            ...retry.settings,
            configuration_version: 5,
          },
        })
      })
    )
    renderProfile(
      <BusinessProfileSection canConfigure onOpenDocumentSettings={() => {}} />
    )
    const user = userEvent.setup()
    const name = await screen.findByLabelText("Business name")
    await user.clear(name)
    await user.type(name, "Committed name")
    await user.click(screen.getByRole("button", { name: "Save business name" }))
    await screen.findByRole("button", {
      name: "Retry the same profile request",
    })

    await user.type(
      screen.getByLabelText("Business phone (optional)"),
      "+974 4400 0000"
    )
    await user.click(
      screen.getByRole("button", { name: "Save contact details" })
    )
    await screen.findByRole("button", {
      name: "Load latest profile for review",
    })

    // The uncertain name save had committed server-side before the reload.
    current = {
      ...configuration,
      settings: {
        ...configuration.settings,
        shop_name: "Committed name",
        configuration_version: 4,
      },
    }
    await user.click(
      screen.getByRole("button", { name: "Load latest profile for review" })
    )
    // The reload landed: the contact card shows the review notice while the
    // name draft now matches the committed saved value.
    await screen.findByText(/Latest saved profile loaded/)
    expect(screen.getByLabelText("Business name")).toHaveValue("Committed name")
    // The draft now matches the saved value, but Retry resubmits the
    // retained command with its original idempotency key.
    const retry = screen.getByRole("button", {
      name: "Retry the same profile request",
    })
    expect(retry).toBeEnabled()
    await user.click(retry)
    await screen.findByText(/Business profile saved. Previously issued/)
    expect(bodies).toHaveLength(3)
    expect(bodies[2]).toBe(bodies[0])
    await waitFor(() => expect(sessionReads()).toBe(1))
  })
})
