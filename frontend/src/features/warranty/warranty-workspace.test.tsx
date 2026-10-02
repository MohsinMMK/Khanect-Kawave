import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from "@tanstack/react-router"
import { render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test"

import type { Role, WarrantyClaim } from "@/lib/types"

import { WarrantyWorkspace } from "./warranty-workspace"

const authState = { role: "accountant" as Role }

vi.mock("@/lib/auth", () => ({
  useAuth: () => ({
    user: { id: "u1", username: "staff", role: authState.role },
    isLoading: false,
    isError: false,
    login: vi.fn(),
    logout: vi.fn(),
  }),
}))

vi.mock("@/components/ui/sidebar", () => ({
  SidebarTrigger: ({ className }: { className?: string }) => (
    <button type="button" className={className} aria-label="Toggle Sidebar" />
  ),
}))

const policies = [
  {
    id: "policy-1",
    name: "Standard device cover",
    duration_days: 365,
    coverage_text: "Current policy wording changed after the sale.",
    not_legal_guidance: true,
    is_active: true,
  },
]

const snapshots = [
  {
    id: "w1",
    device_id: "dev-1",
    policy_id: "policy-1",
    sale_document_id: "sale-1",
    starts_on: "2026-09-01",
    ends_on: "2027-09-01",
    coverage_text: "Saved snapshot: screen and battery cover.",
    status: "active",
    not_legal_guidance: true,
  },
  {
    id: "w2",
    device_id: "dev-2",
    policy_id: "policy-1",
    sale_document_id: null,
    starts_on: "2025-01-01",
    ends_on: "2026-01-01",
    coverage_text: "Saved expired snapshot coverage.",
    status: "expired",
    not_legal_guidance: true,
  },
]

const devices = [
  {
    id: "dev-1",
    variant_id: "v1",
    condition_at_acquisition: "new",
    status: "sold",
    acquisition_cost: null,
    current_cost: null,
    notes: "",
    identifiers: [
      {
        id: "imei-primary",
        identifier_type: "imei",
        value: "111111111111111",
        manufacturer_scope: "Physical SIM",
      },
      {
        id: "imei-secondary",
        identifier_type: "imei",
        value: "222222222222222",
        manufacturer_scope: "eSIM",
      },
    ],
    warranties: [],
  },
  {
    id: "dev-2",
    variant_id: "v2",
    condition_at_acquisition: "used",
    status: "sold",
    acquisition_cost: null,
    current_cost: null,
    notes: "",
    identifiers: [
      {
        id: "serial",
        identifier_type: "serial",
        value: "SERIAL-EXPIRED-9",
        manufacturer_scope: "Manufacturer serial",
      },
    ],
    warranties: [],
  },
]

const initialClaims: WarrantyClaim[] = [
  {
    id: "c1",
    warranty_id: "w1",
    document_id: null,
    status: "open",
    notes: "Customer reported display flicker.",
  },
  {
    id: "c2",
    warranty_id: "w2",
    document_id: null,
    status: "closed",
    notes: "Serial inspection logged.",
  },
]

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  })
}

function requestBody(init?: RequestInit): unknown {
  return typeof init?.body === "string" ? JSON.parse(init.body) : {}
}

function installFetch() {
  let claims = initialClaims.map((claim) => ({ ...claim }))
  const created: { warranty_id: string; notes: string }[] = []
  const patched: { id: string; status: string }[] = []
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string, init?: RequestInit) => {
      const url = String(input)
      if (url.endsWith("/api/warranty-policies")) return json(policies)
      if (url.endsWith("/api/device-warranties")) return json(snapshots)
      if (url.includes("/api/devices")) return json(devices)
      const patchMatch = url.match(/\/api\/warranty-claims\/([^/]+)$/)
      if (patchMatch && init?.method === "PATCH") {
        const payload = requestBody(init) as { status: string }
        const id = patchMatch[1]
        patched.push({ id, status: payload.status })
        claims = claims.map((claim) =>
          claim.id === id ? { ...claim, status: payload.status } : claim
        )
        return json(claims.find((claim) => claim.id === id))
      }
      if (url.endsWith("/api/warranty-claims") && init?.method === "POST") {
        const payload = requestBody(init) as {
          warranty_id: string
          notes: string
        }
        created.push(payload)
        const claim: WarrantyClaim = {
          id: `c${claims.length + 1}`,
          warranty_id: payload.warranty_id,
          document_id: null,
          status: "noted",
          notes: payload.notes,
        }
        claims = [...claims, claim]
        return json(claim)
      }
      if (url.includes("/api/warranty-claims/page")) {
        const params = new URL(url, "http://local").searchParams
        const search = params.get("search")?.toLowerCase() ?? ""
        const status = params.get("status")
        const items = claims.flatMap((claim) => {
          const snapshot = snapshots.find(
            (item) => item.id === claim.warranty_id
          )
          const device = devices.find((item) => item.id === snapshot?.device_id)
          if (!snapshot || !device) return []
          const text = [
            claim.id,
            claim.status,
            claim.notes,
            snapshot.coverage_text,
            device.id,
            ...device.identifiers.flatMap((identifier) => [
              identifier.identifier_type,
              identifier.value,
              identifier.manufacturer_scope ?? "",
            ]),
          ]
            .join(" ")
            .toLowerCase()
          if ((status && claim.status !== status) || !text.includes(search))
            return []
          return [{ claim, snapshot, device }]
        })
        return json({ items, next_cursor: null })
      }
      if (url.endsWith("/api/warranty-claims")) return json(claims)
      return json({ error: { code: "not_found", message: url } }, 404)
    })
  )
  return { created, patched }
}

function renderWarrantyWorkspace() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  const rootRoute = createRootRoute({
    component: () => (
      <QueryClientProvider client={queryClient}>
        <Outlet />
      </QueryClientProvider>
    ),
  })
  const warrantiesRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: "/warranties",
    component: WarrantyWorkspace,
  })
  const documentRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: "/documents/$documentId",
    component: () => <p>Document</p>,
  })
  const deviceRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: "/devices/$deviceId",
    component: () => <p>Device</p>,
  })
  const router = createRouter({
    routeTree: rootRoute.addChildren([
      warrantiesRoute,
      documentRoute,
      deviceRoute,
    ]),
    history: createMemoryHistory({ initialEntries: ["/warranties"] }),
  })
  return render(<RouterProvider router={router} />)
}

describe("WarrantyWorkspace", () => {
  beforeEach(() => {
    authState.role = "accountant"
    Object.defineProperty(window, "innerWidth", {
      configurable: true,
      value: 1280,
    })
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it("searches secondary identifiers and manufacturer scope while reading snapshot coverage", async () => {
    installFetch()
    const user = userEvent.setup()
    renderWarrantyWorkspace()

    expect(
      await screen.findByText("Saved snapshot: screen and battery cover.")
    ).toBeInTheDocument()
    const initiallySelectedClaim = screen.getByRole("button", {
      name: /111111111111111.*Open/,
    })
    expect(screen.getByRole("list")).toContainElement(
      initiallySelectedClaim.closest("li")
    )
    expect(initiallySelectedClaim).toHaveAttribute("aria-expanded", "true")
    await user.click(screen.getByText("Technical details"))
    expect(screen.getByText("222222222222222")).toBeVisible()
    expect(
      screen.queryByText("Current policy wording changed after the sale.")
    ).not.toBeInTheDocument()

    await user.click(initiallySelectedClaim)
    expect(initiallySelectedClaim).toHaveAttribute("aria-expanded", "false")
    expect(
      screen.queryByText("Saved snapshot: screen and battery cover.")
    ).not.toBeInTheDocument()
    await user.click(initiallySelectedClaim)
    expect(initiallySelectedClaim).toHaveAttribute("aria-expanded", "true")

    const search = screen.getByLabelText("Search claim notes")
    await user.type(search, "222222222222222")
    expect(
      await screen.findByRole("button", { name: /111111111111111.*Open/ })
    ).toBeInTheDocument()
    await user.clear(search)
    await user.type(search, "esim")
    expect(
      await screen.findByRole("button", { name: /111111111111111.*Open/ })
    ).toBeInTheDocument()

    await user.clear(search)
    await user.click(screen.getByLabelText("Filter claim status"))
    await user.click(await screen.findByRole("option", { name: "Closed" }))
    expect(
      await screen.findByRole("button", { name: /SERIAL-EXPIRED-9.*Closed/ })
    ).toBeInTheDocument()
    expect(
      screen.getByText("Saved expired snapshot coverage.")
    ).toBeInTheDocument()
    expect(screen.getAllByText("Expired").length).toBeGreaterThan(0)
  })

  it("creates a claim through review, retains the draft on Back, and excludes inactive snapshots", async () => {
    const { created } = installFetch()
    const user = userEvent.setup()
    renderWarrantyWorkspace()

    await user.click(
      await screen.findByRole("button", { name: "Record claim note" })
    )
    await user.click(screen.getByLabelText("Device warranty"))
    expect(
      await screen.findByRole("option", { name: /222222222222222.*Active/ })
    ).toBeInTheDocument()
    expect(
      screen.queryByRole("option", { name: /SERIAL-EXPIRED-9/ })
    ).not.toBeInTheDocument()
    await user.click(
      await screen.findByRole("option", { name: /222222222222222.*Active/ })
    )
    await user.type(
      screen.getByLabelText("Claim note"),
      "Display flicker after charging"
    )
    await user.click(screen.getByRole("button", { name: "Review claim" }))
    expect(
      screen.getByRole("heading", { name: "Review claim note" })
    ).toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Back" }))
    expect(screen.getByLabelText("Claim note")).toHaveValue(
      "Display flicker after charging"
    )
    await user.click(screen.getByRole("button", { name: "Review claim" }))
    await user.click(screen.getByRole("button", { name: "Save claim" }))

    await waitFor(() =>
      expect(created).toEqual([
        { warranty_id: "w1", notes: "Display flicker after charging" },
      ])
    )
    expect(
      await screen.findByText("Claim note saved", {
        selector: "[data-slot='alert-title']",
      })
    ).toBeInTheDocument()
  })

  it("initializes status from the selected claim and resets between claims", async () => {
    const { patched } = installFetch()
    const user = userEvent.setup()
    renderWarrantyWorkspace()

    await user.click(
      await screen.findByRole("button", { name: "Update status" })
    )
    expect(screen.getByLabelText("Claim status")).toHaveTextContent("Open")
    await user.click(screen.getByLabelText("Claim status"))
    await user.click(await screen.findByRole("option", { name: "Noted" }))
    await user.click(screen.getByRole("button", { name: "Update claim" }))
    await waitFor(() =>
      expect(patched).toEqual([{ id: "c1", status: "noted" }])
    )
    await user.click(await screen.findByRole("button", { name: "Done" }))

    const closedClaim = screen.getByRole("button", {
      name: /SERIAL-EXPIRED-9.*Closed/,
    })
    closedClaim.focus()
    await user.keyboard("{Enter}")
    expect(closedClaim).toHaveAttribute("aria-expanded", "true")
    await user.click(screen.getByRole("button", { name: "Update status" }))
    expect(screen.getByLabelText("Claim status")).toHaveTextContent("Closed")
  })

  it("keeps policy creation restricted while claim actions remain available to staff", async () => {
    authState.role = "cashier"
    installFetch()
    renderWarrantyWorkspace()

    expect(
      await screen.findByRole("button", { name: "Record claim note" })
    ).toBeInTheDocument()
    await screen.findByRole("button", { name: /111111111111111.*Open/ })
    expect(
      screen.getByRole("button", { name: "Update status" })
    ).toBeInTheDocument()
    expect(screen.queryByText("New policy")).not.toBeInTheDocument()
  })

  it("shares search and status controls across tabs and resets them when the tab changes", async () => {
    installFetch()
    const user = userEvent.setup()
    renderWarrantyWorkspace()

    await screen.findByRole("button", { name: /111111111111111.*Open/ })
    await user.type(screen.getByLabelText("Search claim notes"), "flicker")
    await user.click(screen.getByRole("tab", { name: "Device warranties" }))

    const deviceSearch = screen.getByLabelText("Search device warranties")
    expect(deviceSearch).toHaveValue("")
    expect(
      screen.getByText("Saved expired snapshot coverage.")
    ).toBeInTheDocument()
    await user.click(screen.getByLabelText("Filter device warranty status"))
    await user.click(await screen.findByRole("option", { name: "Active" }))
    expect(
      screen.queryByText("Saved expired snapshot coverage.")
    ).not.toBeInTheDocument()

    await user.click(screen.getByRole("tab", { name: "Policies" }))
    expect(screen.getByLabelText("Search policies")).toHaveValue("")
    expect(screen.getByLabelText("Filter policy status")).toHaveTextContent(
      "All"
    )
    await user.click(screen.getByLabelText("Filter policy status"))
    await user.click(await screen.findByRole("option", { name: "Inactive" }))
    expect(screen.getByText("No matching policies")).toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Clear filters" }))
    expect(screen.getByText("Standard device cover")).toBeInTheDocument()
  })

  it("opens mobile claim detail in one drawer and replaces it with the status flow", async () => {
    Object.defineProperty(window, "innerWidth", {
      configurable: true,
      value: 390,
    })
    installFetch()
    const user = userEvent.setup()
    renderWarrantyWorkspace()

    await user.click(
      await screen.findByRole("button", { name: /111111111111111.*Open/ })
    )
    expect(
      await screen.findByText("Saved warranty coverage")
    ).toBeInTheDocument()
    expect(screen.getAllByRole("dialog")).toHaveLength(1)
    expect(
      screen.getByRole("button", { name: "Close claim note" })
    ).toBeVisible()
    await user.click(screen.getByRole("button", { name: "Update status" }))
    await waitFor(() => {
      expect(
        screen.getByRole("heading", { name: "Update claim status" })
      ).toBeInTheDocument()
      expect(screen.getAllByRole("dialog")).toHaveLength(1)
    })
  })
})
