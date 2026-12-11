import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import {
  createMemoryHistory,
  createRootRouteWithContext,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from "@tanstack/react-router"
import { act, render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { useState } from "react"
import { afterEach, describe, expect, it, vi } from "vite-plus/test"

import { SidebarShopMenu } from "@/components/sidebar-shop-menu"
import { SidebarProvider } from "@/components/ui/sidebar"
import { AuthProvider } from "@/lib/auth"
import type { BusinessConfiguration } from "@/lib/business-configuration"
import { sessionRuntime } from "@/lib/session-runtime"
import { SessionWorkspaceBoundary } from "@/lib/session-workspace"
import type { AuthUser } from "@/lib/types"
import type { RouterContext } from "@/routes/__root"

import { BusinessProfileSection } from "./business-profile"

const configuration: BusinessConfiguration = {
  business_id: "business-a",
  settings: {
    shop_name: "A shop",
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

function sessionUser(displayName: string): AuthUser {
  return {
    id: "owner",
    username: "owner@example.test",
    role: "owner",
    identity: {
      kind: "managed",
      email: "owner@example.test",
      email_verified: true,
      display_name: "Owner",
    },
    current_business: {
      business_id: "business-a",
      display_name: displayName,
    },
    capabilities: ["business_configure", "member_manage"],
    onboarding: { managed: true, complete: true },
  }
}

function json(value: unknown, status = 200) {
  return new Response(JSON.stringify(value), { status })
}

function savedBody(body: BodyInit | null | undefined): {
  shop_name?: string
} {
  if (typeof body !== "string") throw new Error("Expected a JSON request body.")
  const parsed: unknown = JSON.parse(body)
  if (!parsed || typeof parsed !== "object" || !("settings" in parsed))
    return {}
  const settings = parsed.settings
  if (!settings || typeof settings !== "object") return {}
  const name = "shop_name" in settings ? settings.shop_name : undefined
  return { shop_name: typeof name === "string" ? name : undefined }
}

function OpenDraft() {
  const [value, setValue] = useState("open draft")
  return (
    <input
      aria-label="Open draft"
      value={value}
      onChange={(event) => setValue(event.target.value)}
    />
  )
}

function renderProfile() {
  const authClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false, refetchOnWindowFocus: false },
    },
  })
  const rootRoute = createRootRouteWithContext<RouterContext>()({
    component: () => (
      <QueryClientProvider client={authClient}>
        <AuthProvider>
          <SessionWorkspaceBoundary>
            {() => (
              <>
                <SidebarProvider>
                  <SidebarShopMenu role="owner" onNavigate={() => {}} />
                </SidebarProvider>
                <OpenDraft />
                <BusinessProfileSection canConfigure />
              </>
            )}
          </SessionWorkspaceBoundary>
        </AuthProvider>
      </QueryClientProvider>
    ),
  })
  const indexRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: "/",
    component: () => <Outlet />,
  })
  const router = createRouter({
    routeTree: rootRoute.addChildren([indexRoute]),
    history: createMemoryHistory({ initialEntries: ["/"] }),
    context: {
      queryClient: authClient,
      authQueryClient: authClient,
      authUser: null,
    },
  })
  render(<RouterProvider router={router} />)
}

afterEach(() => {
  vi.unstubAllGlobals()
  sessionRuntime.adopt(null, true)
})

describe("business name session refresh", () => {
  it("updates the sidebar name without advancing the epoch or dropping a draft", async () => {
    let settings = configuration.settings
    let sidebarName = "A shop"
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string, init?: RequestInit) => {
        const path = String(input)
        const method = init?.method ?? "GET"
        if (path.includes("/api/auth/me")) return json(sessionUser(sidebarName))
        if (!path.includes("/api/business/onboarding")) return json({})
        if (method === "GET") return json({ ...configuration, settings })
        const patch = savedBody(init?.body)
        settings = {
          ...settings,
          ...(typeof patch.shop_name === "string"
            ? { shop_name: patch.shop_name }
            : {}),
          configuration_version: settings.configuration_version + 1,
        }
        if (typeof patch.shop_name === "string") sidebarName = patch.shop_name
        return json({ ...configuration, settings })
      })
    )
    renderProfile()
    const user = userEvent.setup()
    expect(
      await screen.findByRole("button", { name: /A shop/ })
    ).toBeInTheDocument()
    await screen.findByLabelText("Shop name")
    const epoch = sessionRuntime.getSnapshot().epoch
    expect(sessionRuntime.getSnapshot().phase).toBe("active")

    const draft = screen.getByLabelText("Open draft")
    await user.type(draft, " note")
    await user.clear(screen.getByLabelText("Shop name"))
    await user.type(screen.getByLabelText("Shop name"), "Renamed shop")
    await user.click(screen.getByRole("button", { name: "Save" }))

    expect(
      await screen.findByRole("button", { name: /Renamed shop/ })
    ).toBeInTheDocument()
    expect(sessionRuntime.getSnapshot().epoch).toBe(epoch)
    expect(sessionRuntime.getSnapshot().phase).toBe("active")
    expect(screen.getByLabelText("Open draft")).toHaveValue("open draft note")
  })

  it("leaves the published name unchanged when the session read fails, then retries", async () => {
    let settings = configuration.settings
    let sidebarName = "A shop"
    let holdFailures = false
    const held: Array<() => void> = []
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string, init?: RequestInit) => {
        const path = String(input)
        const method = init?.method ?? "GET"
        if (path.includes("/api/auth/me")) {
          if (holdFailures) {
            await new Promise<void>((resolve) => {
              held.push(resolve)
            })
            return new Response("unavailable", { status: 500 })
          }
          return json(sessionUser(sidebarName))
        }
        if (!path.includes("/api/business/onboarding")) return json({})
        if (method === "GET") return json({ ...configuration, settings })
        const patch = savedBody(init?.body)
        settings = {
          ...settings,
          ...(typeof patch.shop_name === "string"
            ? { shop_name: patch.shop_name }
            : {}),
          configuration_version: settings.configuration_version + 1,
        }
        if (typeof patch.shop_name === "string") sidebarName = patch.shop_name
        return json({ ...configuration, settings })
      })
    )
    renderProfile()
    const user = userEvent.setup()
    expect(
      await screen.findByRole("button", { name: /A shop/ })
    ).toBeInTheDocument()
    await screen.findByLabelText("Shop name")
    const epoch = sessionRuntime.getSnapshot().epoch

    const draft = screen.getByLabelText("Open draft")
    await user.type(draft, " note")
    await user.clear(screen.getByLabelText("Shop name"))
    await user.type(screen.getByLabelText("Shop name"), "Renamed shop")
    holdFailures = true
    await user.click(screen.getByRole("button", { name: "Save" }))
    await screen.findByText(/Shop profile saved\. New invoices/)
    await waitFor(() => expect(held.length).toBeGreaterThan(0))
    holdFailures = false
    await act(async () => {
      for (const release of held.splice(0)) release()
      await new Promise((resolve) => setTimeout(resolve, 30))
    })

    expect(screen.getByRole("button", { name: /A shop/ })).toBeInTheDocument()
    expect(
      screen.queryByRole("button", { name: /Renamed shop/ })
    ).not.toBeInTheDocument()
    expect(sessionRuntime.getSnapshot().epoch).toBe(epoch)
    expect(sessionRuntime.getSnapshot().phase).toBe("active")
    expect(screen.getByLabelText("Open draft")).toHaveValue("open draft note")

    await user.type(screen.getByLabelText("Phone"), "+974 4400 0000")
    await user.click(screen.getByRole("button", { name: "Save" }))
    expect(
      await screen.findByRole("button", { name: /Renamed shop/ })
    ).toBeInTheDocument()
    expect(sessionRuntime.getSnapshot().epoch).toBe(epoch)
    expect(sessionRuntime.getSnapshot().phase).toBe("active")
    expect(screen.getByLabelText("Open draft")).toHaveValue("open draft note")
  })
})
