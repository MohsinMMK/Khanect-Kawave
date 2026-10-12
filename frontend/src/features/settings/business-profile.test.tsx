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

function setup(canConfigure = true) {
  renderProfile(<BusinessProfileSection canConfigure={canConfigure} />)
}
afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  sessionRuntime.adopt(null, true)
})
beforeEach(() => {
  sessionRuntime.adopt(sessionUser, true)
})
describe("managed Shop profile", () => {
  it("shows the profile groups and leaves document style and paper to Invoices & quotes", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => json(configuration))
    )
    setup()
    expect(
      await screen.findByRole("group", { name: "Logo and name" })
    ).toBeInTheDocument()
    expect(
      screen.getByRole("heading", { name: "Shop profile", level: 1 })
    ).toBeInTheDocument()
    expect(
      screen.getByRole("group", { name: "Contact details" })
    ).toBeInTheDocument()
    expect(
      screen.getByRole("group", { name: "How it looks on documents" })
    ).toBeInTheDocument()
    expect(
      screen.getByRole("region", { name: "Example invoice" })
    ).toBeInTheDocument()
    expect(screen.queryByLabelText("Default style")).toBeNull()
    expect(screen.queryByLabelText("Default paper")).toBeNull()
    expect(
      screen.queryByRole("button", { name: "Invoices & quotes" })
    ).toBeNull()
  })
  it("does not request configuration without the admin capability", async () => {
    const fetch = vi.fn()
    vi.stubGlobal("fetch", fetch)
    setup(false)
    expect(await screen.findByText("Owner access needed")).toBeInTheDocument()
    expect(
      screen.getByRole("heading", { name: "Shop profile", level: 1 })
    ).toBeInTheDocument()
    expect(fetch).not.toHaveBeenCalled()
  })
  it("retains a proposed name on conflict until the latest saved version is explicitly reviewed", async () => {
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
    await user.clear(await screen.findByLabelText("Shop name"))
    await user.type(screen.getByLabelText("Shop name"), "Proposed business")
    await user.click(screen.getByRole("button", { name: "Save" }))
    await screen.findByRole("button", { name: "Load latest details" })
    expect(screen.getByLabelText("Shop name")).toHaveValue("Proposed business")
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled()
    current = {
      ...configuration,
      settings: {
        ...configuration.settings,
        shop_name: "Other admin's name",
        // A field this person never touched.
        business_phone: "+974 4444 0000",
        configuration_version: 4,
      },
    }
    await user.click(
      screen.getByRole("button", { name: "Load latest details" })
    )
    await screen.findByText("Currently saved: Other admin's name")
    expect(screen.getByLabelText("Shop name")).toHaveValue("Proposed business")
    // The untouched phone takes their value instead of reverting it.
    expect(screen.getByLabelText("Phone")).toHaveValue("+974 4444 0000")
    await user.click(screen.getByRole("button", { name: "Save" }))
    await screen.findByRole("button", { name: "Load latest details" })
    expect(bodies[1]?.expected_version).toBe(4)
    expect(bodies[1]?.settings).toEqual({ shop_name: "Proposed business" })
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
          settings: {
            ...configuration.settings,
            business_phone: "+974 4400 0000",
            configuration_version: 4,
          },
        })
      })
    )
    setup()
    const user = userEvent.setup()
    await user.type(await screen.findByLabelText("Phone"), "+974 4400 0000")
    await user.click(screen.getByRole("button", { name: "Save" }))
    await screen.findByRole("button", { name: "Try again" })
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Shop profile was not saved. We couldn't confirm this was saved. Try again — it won't be saved twice."
    )
    expect(screen.getByLabelText("Phone")).toBeDisabled()
    await user.click(screen.getByRole("button", { name: "Try again" }))
    await screen.findByText(/Shop profile saved. New invoices, quotes/)
    expect(bodies[1]).toBe(bodies[0])
    expect(sessionReads()).toBe(0)
  })
  it("adopts the logo's new version so the next profile save is not refused", async () => {
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:preview")
    vi.spyOn(URL, "revokeObjectURL").mockReturnValue(undefined)
    const bodies: { path: string; body: Record<string, unknown> }[] = []
    vi.stubGlobal(
      "fetch",
      vi.fn(async (path: string, options: RequestInit) => {
        if (String(path).includes("/api/auth/me")) return json(sessionUser)
        if (options.method === "GET") return json(configuration)
        const body = JSON.parse(options.body as string)
        bodies.push({ path: String(path), body })
        if (String(path).endsWith("/api/settings/logo"))
          return json({
            ...configuration.settings,
            logo: {
              asset_id: "asset-1",
              sha256: "abc123",
              mime: "image/png",
              byte_size: 2048,
              width: 400,
              height: 120,
              uploaded_at: "2026-10-08T00:00:00Z",
            },
            configuration_version: 4,
          })
        return json({
          ...configuration,
          settings: {
            ...configuration.settings,
            ...body.settings,
            configuration_version: 5,
          },
        })
      })
    )
    setup()
    const user = userEvent.setup()
    await user.upload(
      await screen.findByLabelText("Choose an image"),
      new File([new Uint8Array([137, 80, 78, 71])], "logo.png", {
        type: "image/png",
      })
    )
    expect(await screen.findByAltText("Current logo")).toHaveAttribute(
      "src",
      "/api/settings/logo?v=abc123"
    )
    await user.type(screen.getByLabelText("Phone"), "4400")
    await user.click(screen.getByRole("button", { name: "Save" }))
    await waitFor(() => expect(bodies).toHaveLength(2))
    expect(bodies[0]?.body.expected_version).toBe(3)
    expect(bodies[1]?.body).toMatchObject({
      expected_version: 4,
      settings: { business_phone: "4400" },
    })
  })
})

describe("managed Shop profile save bar", () => {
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
    renderProfile(<BusinessProfileSection canConfigure />)
    return { bodies, user: userEvent.setup() }
  }

  it("saves the name and contact details together in one command", async () => {
    const { bodies, user } = setupCards()
    const name = await screen.findByLabelText("Shop name")
    expect(screen.queryByRole("button", { name: "Save" })).toBeNull()

    await user.clear(name)
    await user.type(name, "New business name")
    await user.type(screen.getByLabelText("Phone"), "+974 4400 0000")
    expect(screen.getByText("2 unsaved changes")).toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Save" }))
    await screen.findByText(/Shop profile saved. New invoices, quotes/)
    await waitFor(() => expect(sessionReads()).toBe(1))
    expect(bodies).toHaveLength(1)
    expect(bodies[0]).toMatchObject({
      expected_version: 3,
      idempotency_key: expect.any(String),
      settings: {
        shop_name: "New business name",
        business_phone: "+974 4400 0000",
      },
    })
    expect(Object.keys(bodies[0].settings as object).sort()).toEqual([
      "business_phone",
      "shop_name",
    ])

    await user.type(screen.getByLabelText("Email"), "shop@example.test")
    await user.click(screen.getByRole("button", { name: "Save" }))
    await waitFor(() => expect(bodies).toHaveLength(2))
    expect(bodies[1]).toMatchObject({
      expected_version: 4,
      settings: { business_email: "shop@example.test" },
    })
    expect(Object.keys(bodies[1].settings as object)).toEqual([
      "business_email",
    ])
    expect(bodies[1]?.idempotency_key).not.toBe(bodies[0]?.idempotency_key)
  })

  it("rejects business names longer than 120 bytes before sending", async () => {
    const { bodies, user } = setupCards()
    const name = await screen.findByLabelText("Shop name")
    // 41 Arabic presentation letters encode as 123 UTF-8 bytes.
    await user.clear(name)
    await user.type(name, "ﻡ".repeat(41))
    expect(
      screen.getByText(
        "Use a shorter name: up to 120 English letters or about 60 Arabic letters."
      )
    ).toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Save" }))
    expect(name).toHaveFocus()
    expect(bodies).toHaveLength(0)
    expect(sessionReads()).toBe(0)
  })

  it("keeps an uncertain command for retry until it is discarded", async () => {
    const bodies: string[] = []
    vi.stubGlobal(
      "fetch",
      vi.fn(async (path: string, options: RequestInit) => {
        if (String(path).includes("/api/auth/me")) return json(sessionUser)
        if (options.method === "GET") return json(configuration)
        bodies.push(options.body as string)
        if (bodies.length === 1) throw new TypeError("lost response")
        const body = JSON.parse(options.body as string) as {
          settings: Record<string, unknown>
        }
        return json({
          ...configuration,
          settings: {
            ...configuration.settings,
            ...body.settings,
            configuration_version: 4,
          },
        })
      })
    )
    renderProfile(<BusinessProfileSection canConfigure />)
    const user = userEvent.setup()
    const name = await screen.findByLabelText("Shop name")
    await user.clear(name)
    await user.type(name, "Uncertain name")
    await user.click(screen.getByRole("button", { name: "Save" }))
    // The save bar offers the same command again; the fields stay frozen.
    expect(
      await screen.findByRole("button", { name: "Try again" })
    ).toBeEnabled()
    expect(screen.getByText("1 unsaved change")).toBeInTheDocument()
    expect(name).toBeDisabled()

    // Discard drops the retained command; the next save is a new command.
    await user.click(screen.getByRole("button", { name: "Discard" }))
    expect(name).toBeEnabled()
    expect(name).toHaveValue("A shop")
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull()
    await user.clear(name)
    await user.type(name, "Second name")
    await user.click(screen.getByRole("button", { name: "Save" }))
    await screen.findByText(/Shop profile saved. New invoices, quotes/)
    expect(bodies).toHaveLength(2)
    const [first, second] = bodies.map(
      (body) =>
        JSON.parse(body) as {
          idempotency_key: string
          settings: Record<string, unknown>
        }
    )
    expect(second?.settings).toEqual({ shop_name: "Second name" })
    expect(second?.idempotency_key).not.toBe(first?.idempotency_key)
  })
})
