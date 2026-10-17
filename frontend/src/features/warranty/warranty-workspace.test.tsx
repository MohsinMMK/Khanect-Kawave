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

import { validateWarrantySearch } from "@/routes/_app/warranties"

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

type FixtureIdentifier = {
  id: string
  identifier_type: string
  value: string
  manufacturer_scope: string | null
}

type FixtureDevice = {
  id: string
  identifiers: FixtureIdentifier[]
  acquisition_cost: string
  current_cost: string
}

type FixtureSnapshot = {
  id: string
  device_id: string
  policy_id: string | null
  sale_document_id: string | null
  starts_on: string
  ends_on: string
  coverage_text: string
  status: string
  created_at: string
}

function fixtureStore(options?: {
  bulkActives?: number
  includeRejected?: boolean
}) {
  const devices: FixtureDevice[] = [
    {
      id: "dev-1",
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
      acquisition_cost: "120.00",
      current_cost: "150.00",
    },
    {
      id: "dev-2",
      identifiers: [
        {
          id: "serial",
          identifier_type: "serial",
          value: "SERIAL-EXPIRED-9",
          manufacturer_scope: "Manufacturer serial",
        },
      ],
      acquisition_cost: "40.00",
      current_cost: "60.00",
    },
    {
      id: "dev-old",
      identifiers: [
        {
          id: "imei-old",
          identifier_type: "imei",
          value: "OLD-ARCHIVE-777",
          manufacturer_scope: "Physical SIM",
        },
      ],
      acquisition_cost: "999.00",
      current_cost: "1199.00",
    },
    {
      id: "dev-void",
      identifiers: [
        {
          id: "serial-void",
          identifier_type: "serial",
          value: "VOID-1",
          manufacturer_scope: "Manufacturer serial",
        },
      ],
      acquisition_cost: "10.00",
      current_cost: "20.00",
    },
    {
      id: "dev-target",
      identifiers: [
        {
          id: "imei-target",
          identifier_type: "imei",
          value: "PAGE2-TARGET-555",
          manufacturer_scope: "Physical SIM",
        },
      ],
      acquisition_cost: "70.00",
      current_cost: "90.00",
    },
  ]
  const snapshots: FixtureSnapshot[] = [
    {
      id: "w1",
      device_id: "dev-1",
      policy_id: "policy-1",
      sale_document_id: "sale-1",
      starts_on: "2026-09-01",
      ends_on: "2027-09-01",
      coverage_text: "Saved snapshot: screen and battery cover.",
      status: "active",
      created_at: "2026-09-10T08:00:00+00:00",
    },
    {
      id: "w1-old",
      device_id: "dev-1",
      policy_id: "policy-1",
      sale_document_id: "sale-0",
      starts_on: "2025-05-01",
      ends_on: "2025-08-01",
      coverage_text: "Older expired snapshot for the same device.",
      status: "expired",
      created_at: "2026-05-01T08:00:00+00:00",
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
      created_at: "2026-02-01T08:00:00+00:00",
    },
    {
      id: "w-void",
      device_id: "dev-void",
      policy_id: null,
      sale_document_id: null,
      starts_on: "2025-06-01",
      ends_on: "2025-07-01",
      coverage_text: "Voided snapshot.",
      status: "voided",
      created_at: "2025-06-01T08:00:00+00:00",
    },
    {
      id: "w-old",
      device_id: "dev-old",
      policy_id: "policy-1",
      sale_document_id: "sale-old",
      starts_on: "2025-01-01",
      ends_on: "2026-01-01",
      coverage_text: "Deep archive active snapshot.",
      status: "active",
      created_at: "2025-01-01T08:00:00+00:00",
    },
    {
      id: "w-target",
      device_id: "dev-target",
      policy_id: "policy-1",
      sale_document_id: "sale-target",
      starts_on: "2024-02-01",
      ends_on: "2025-02-01",
      coverage_text: "Page-two target coverage.",
      status: "active",
      created_at: "2024-01-01T08:00:00+00:00",
    },
  ]
  if (options?.includeRejected) {
    devices.push({
      id: "dev-rej",
      identifiers: [
        {
          id: "imei-rej",
          identifier_type: "imei",
          value: "REJECT-ME-1",
          manufacturer_scope: "Physical SIM",
        },
      ],
      acquisition_cost: "1.00",
      current_cost: "2.00",
    })
    snapshots.push({
      id: "w-rejected",
      device_id: "dev-rej",
      policy_id: "policy-1",
      sale_document_id: null,
      starts_on: "2026-09-01",
      ends_on: "2027-09-01",
      coverage_text: "Rejectable active snapshot.",
      status: "active",
      created_at: "2026-09-05T08:00:00+00:00",
    })
  }
  const bulk = options?.bulkActives ?? 0
  for (let index = 0; index < bulk; index += 1) {
    const deviceId = `dev-bulk-${index}`
    devices.push({
      id: deviceId,
      identifiers: [
        {
          id: `bulk-imei-${index}`,
          identifier_type: "imei",
          value: `BULK-IMEI-${index}`,
          manufacturer_scope: "Physical SIM",
        },
      ],
      acquisition_cost: "5.00",
      current_cost: "9.00",
    })
    const created = new Date(Date.UTC(2026, 7, 1, 0, 0, 0) - index * 3_600_000)
    snapshots.push({
      id: `w-bulk-${index}`,
      device_id: deviceId,
      policy_id: "policy-1",
      sale_document_id: null,
      starts_on: "2026-08-01",
      ends_on: "2027-08-01",
      coverage_text: `Bulk active snapshot ${index}.`,
      status: "active",
      created_at: created.toISOString().replace(".000Z", "+00:00"),
    })
  }
  return { devices, snapshots }
}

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

function snapshotMatches(
  snapshot: FixtureSnapshot,
  device: FixtureDevice | undefined,
  search: string
): boolean {
  const query = search.trim().toLowerCase()
  if (!query) return true
  const haystack = [
    snapshot.coverage_text,
    ...(device?.identifiers.flatMap((identifier) => [
      identifier.identifier_type,
      identifier.value,
      identifier.manufacturer_scope ?? "",
    ]) ?? []),
  ]
    .join(" ")
    .toLowerCase()
  return haystack.includes(query)
}

function installFetch(options?: {
  bulkActives?: number
  includeRejected?: boolean
  rejectWarrantyIds?: string[]
  snapshotPageSize?: number
  failSnapshotPages?: number
  holdCursorPages?: boolean
}) {
  const { devices, snapshots } = fixtureStore({
    bulkActives: options?.bulkActives,
    includeRejected: options?.includeRejected,
  })
  let claims = initialClaims.map((claim) => ({ ...claim }))
  const created: { warranty_id: string; notes: string }[] = []
  const patched: { id: string; status: string }[] = []
  const snapshotPageCalls: string[] = []
  const requested: string[] = []
  let remainingPageFailures = options?.failSnapshotPages ?? 0
  const holdFirstCursorPage = options?.holdCursorPages ?? false
  let holdArmed = holdFirstCursorPage
  const cursorReleases: (() => void)[] = []
  const releaseCursorPages = () => {
    const pending = cursorReleases.splice(0, cursorReleases.length)
    pending.forEach((release) => release())
  }
  const projectDevice = (device: FixtureDevice | undefined) => ({
    id: device?.id ?? "unknown",
    identifiers: device?.identifiers ?? [],
  })
  const projectSnapshot = (snapshot: FixtureSnapshot) => {
    const { created_at: _created, ...rest } = snapshot
    return { ...rest, not_legal_guidance: true }
  }
  const orderedSnapshots = [...snapshots].sort((a, b) =>
    a.created_at === b.created_at
      ? b.id.localeCompare(a.id)
      : b.created_at.localeCompare(a.created_at)
  )
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string, init?: RequestInit) => {
      const url = String(input)
      requested.push(url)
      if (url.endsWith("/api/warranty-policies")) return json(policies)
      if (url.includes("/api/device-warranties/page")) {
        snapshotPageCalls.push(url)
        const params = new URL(url, "http://local").searchParams
        const search = params.get("search") ?? ""
        const status = params.get("status")
        const cursor = params.get("cursor")
        const limit = Number(
          params.get("limit") ?? options?.snapshotPageSize ?? 50
        )
        if (remainingPageFailures > 0 && cursor && !holdArmed) {
          remainingPageFailures -= 1
          return json(
            { error: { code: "unavailable", message: "snapshot page failed" } },
            500
          )
        }
        if (holdArmed && cursor) {
          holdArmed = false
          await new Promise<void>((resolve) => {
            cursorReleases.push(resolve)
          })
        }
        const filtered = orderedSnapshots.filter((snapshot) => {
          if (status && snapshot.status !== status) return false
          const device = devices.find((item) => item.id === snapshot.device_id)
          return snapshotMatches(snapshot, device, search)
        })
        const start = cursor
          ? filtered.findIndex((snapshot) => snapshot.id === cursor) + 1
          : 0
        const items = filtered.slice(start, start + limit).map((snapshot) => ({
          snapshot: projectSnapshot(snapshot),
          device: projectDevice(
            devices.find((item) => item.id === snapshot.device_id)
          ),
        }))
        const next =
          start + limit < filtered.length
            ? filtered[start + limit - 1].id
            : null
        return json({ items, next_cursor: next })
      }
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
        if (options?.rejectWarrantyIds?.includes(payload.warranty_id)) {
          return json(
            {
              error: {
                code: "warranty_inactive",
                message: "The selected warranty is no longer active.",
              },
            },
            409
          )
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
          return [
            {
              claim,
              snapshot: projectSnapshot(snapshot),
              device: projectDevice(device),
            },
          ]
        })
        return json({ items, next_cursor: null })
      }
      if (url.endsWith("/api/warranty-claims")) return json(claims)
      return json({ error: { code: "not_found", message: url } }, 404)
    })
  )
  return {
    created,
    patched,
    snapshotPageCalls,
    requested,
    releaseCursorPages,
  }
}

function legacyDeviceCalls(requested: string[]): string[] {
  return requested.filter(
    (url) => url.includes("/api/devices/") || url.endsWith("/api/devices")
  )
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

/** The status select lives in the header's Filters popover. */
async function openFilters(user: ReturnType<typeof userEvent.setup>) {
  if (screen.queryByRole("dialog", { name: "Filters" })) return
  await user.click(screen.getByRole("button", { name: /^Filters/ }))
  await screen.findByRole("dialog", { name: "Filters" })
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

    const firstClaim = await screen.findByRole("button", {
      name: /111111111111111.*Open/,
    })
    expect(screen.getByRole("list")).toContainElement(firstClaim.closest("li"))
    expect(firstClaim).toHaveAttribute("aria-expanded", "false")
    await user.click(firstClaim)
    expect(firstClaim).toHaveAttribute("aria-expanded", "true")
    expect(
      screen.getByText("Saved snapshot: screen and battery cover.")
    ).toBeInTheDocument()
    await user.click(screen.getByText("Technical details"))
    expect(screen.getByText("222222222222222")).toBeVisible()
    expect(
      screen.queryByText("Current policy wording changed after the sale.")
    ).not.toBeInTheDocument()

    await user.click(firstClaim)
    expect(firstClaim).toHaveAttribute("aria-expanded", "false")
    expect(
      screen.queryByText("Saved snapshot: screen and battery cover.")
    ).not.toBeInTheDocument()
    await user.click(firstClaim)
    expect(firstClaim).toHaveAttribute("aria-expanded", "true")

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
    await openFilters(user)
    await user.click(screen.getByLabelText("Filter claim status"))
    await user.click(await screen.findByRole("option", { name: "Closed" }))
    const closedClaim = await screen.findByRole("button", {
      name: /SERIAL-EXPIRED-9.*Closed/,
    })
    await user.click(closedClaim)
    expect(
      screen.getByText("Saved expired snapshot coverage.")
    ).toBeInTheDocument()
    expect(screen.getAllByText("Expired").length).toBeGreaterThan(0)
  })

  it("creates a claim through review, retains the draft on Back, and excludes inactive snapshots", async () => {
    const { created, requested } = installFetch()
    const user = userEvent.setup()
    renderWarrantyWorkspace()

    await screen.findByRole("button", { name: /111111111111111.*Open/ })
    await user.click(screen.getByRole("button", { name: "Record claim note" }))
    await user.click(screen.getByLabelText("Device warranty"))
    expect(
      await screen.findByRole("option", { name: /222222222222222/ })
    ).toBeInTheDocument()
    expect(
      screen.queryByRole("option", { name: /SERIAL-EXPIRED-9/ })
    ).not.toBeInTheDocument()
    await user.click(
      await screen.findByRole("option", { name: /222222222222222/ })
    )
    await user.type(
      screen.getByLabelText("Claim note"),
      "Display flicker after charging"
    )
    await user.click(screen.getByRole("button", { name: "Review claim" }))
    expect(
      screen.getByRole("heading", { name: "Review claim note" })
    ).toBeInTheDocument()
    expect(
      screen.getByText("Saved snapshot: screen and battery cover.")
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
    expect(legacyDeviceCalls(requested)).toHaveLength(0)
  })

  it("selects an active snapshot beyond the first page by server search without preloading devices", async () => {
    const { created, requested, snapshotPageCalls } = installFetch({
      bulkActives: 54,
    })
    const user = userEvent.setup()
    renderWarrantyWorkspace()

    await screen.findByRole("button", { name: /111111111111111.*Open/ })
    await user.click(screen.getByRole("button", { name: "Record claim note" }))
    await user.click(screen.getByLabelText("Device warranty"))
    expect(
      await screen.findByRole("option", { name: /BULK-IMEI-0/ })
    ).toBeInTheDocument()
    expect(
      screen.queryByRole("option", { name: /PAGE2-TARGET-555/ })
    ).not.toBeInTheDocument()

    await user.type(
      screen.getByLabelText("Search active warranties"),
      "PAGE2-TARGET-555"
    )
    await waitFor(() =>
      expect(
        snapshotPageCalls.some((url) =>
          url.includes(`search=${encodeURIComponent("PAGE2-TARGET-555")}`)
        )
      ).toBe(true)
    )
    await user.click(screen.getByLabelText("Device warranty"))
    const targetOption = await screen.findByRole("option", {
      name: /PAGE2-TARGET-555/,
    })
    expect(targetOption).toHaveTextContent("Physical SIM")
    await user.click(targetOption)
    await user.type(
      screen.getByLabelText("Claim note"),
      "Page-two device reported a fault"
    )
    await user.click(screen.getByRole("button", { name: "Review claim" }))
    expect(
      screen.getByRole("heading", { name: "Review claim note" })
    ).toBeInTheDocument()
    expect(screen.getByText(/PAGE2-TARGET-555/)).toBeInTheDocument()
    expect(screen.getByText(/Page-two target coverage\./)).toBeInTheDocument()
    expect(
      screen.queryByText("Current policy wording changed after the sale.")
    ).not.toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Back" }))
    expect(screen.getByLabelText("Claim note")).toHaveValue(
      "Page-two device reported a fault"
    )
    expect(screen.getByLabelText("Search active warranties")).toHaveValue(
      "PAGE2-TARGET-555"
    )
    await user.click(screen.getByRole("button", { name: "Review claim" }))
    await user.click(screen.getByRole("button", { name: "Save claim" }))

    await waitFor(() =>
      expect(created).toEqual([
        { warranty_id: "w-target", notes: "Page-two device reported a fault" },
      ])
    )
    const filteredCall = snapshotPageCalls.find((url) =>
      url.includes(`search=${encodeURIComponent("PAGE2-TARGET-555")}`)
    )
    expect(filteredCall).toBeDefined()
    expect(filteredCall).not.toContain("cursor=")
    expect(legacyDeviceCalls(requested)).toHaveLength(0)
  })

  it("returns complete same-device history from one filtered server request", async () => {
    const { snapshotPageCalls } = installFetch()
    const user = userEvent.setup()
    renderWarrantyWorkspace()

    await screen.findByRole("button", { name: /111111111111111.*Open/ })
    await user.click(screen.getByRole("tab", { name: "Device warranties" }))
    expect(
      await screen.findByText("Saved snapshot: screen and battery cover.")
    ).toBeInTheDocument()

    await user.type(
      screen.getByLabelText("Search device warranties"),
      "111111111111111"
    )
    await waitFor(() =>
      expect(
        screen.queryByText("Searching device warranties…")
      ).not.toBeInTheDocument()
    )
    expect(
      await screen.findByText("Older expired snapshot for the same device.")
    ).toBeInTheDocument()
    expect(
      screen.getByText("Saved snapshot: screen and battery cover.")
    ).toBeInTheDocument()
    expect(screen.getByText("2 loaded device warranties")).toBeInTheDocument()
    const filteredCalls = snapshotPageCalls.filter((url) =>
      url.includes(`search=${encodeURIComponent("111111111111111")}`)
    )
    expect(filteredCalls.length).toBeGreaterThan(0)
    expect(filteredCalls.every((url) => !url.includes("cursor="))).toBe(true)
  })

  it("finds an old snapshot by server search before loading every page", async () => {
    const { requested, snapshotPageCalls } = installFetch({ bulkActives: 205 })
    const user = userEvent.setup()
    renderWarrantyWorkspace()

    await screen.findByRole("button", { name: /111111111111111.*Open/ })
    await user.click(screen.getByRole("tab", { name: "Device warranties" }))
    expect(
      await screen.findByText("Saved snapshot: screen and battery cover.")
    ).toBeInTheDocument()
    expect(
      screen.queryByText("Deep archive active snapshot.")
    ).not.toBeInTheDocument()

    await user.type(
      screen.getByLabelText("Search device warranties"),
      "OLD-ARCHIVE-777"
    )
    expect(
      await screen.findByText("Deep archive active snapshot.")
    ).toBeInTheDocument()
    expect(
      screen.queryByText("Saved snapshot: screen and battery cover.")
    ).not.toBeInTheDocument()
    const filteredCall = snapshotPageCalls.find((url) =>
      url.includes(`search=${encodeURIComponent("OLD-ARCHIVE-777")}`)
    )
    expect(filteredCall).toBeDefined()
    expect(filteredCall).not.toContain("cursor=")
    expect(
      snapshotPageCalls.filter((url) => url.includes("cursor="))
    ).toHaveLength(0)
    expect(legacyDeviceCalls(requested)).toHaveLength(0)
    expect(screen.queryByText("999.00")).not.toBeInTheDocument()
    expect(screen.queryByText("1199.00")).not.toBeInTheDocument()
  })

  it("keeps previous device warranties visible but inert while a search settles", async () => {
    installFetch({})
    const user = userEvent.setup()
    renderWarrantyWorkspace()

    await screen.findByRole("button", { name: /111111111111111.*Open/ })
    await user.click(screen.getByRole("tab", { name: "Device warranties" }))
    const previous = await screen.findByText(
      "Saved snapshot: screen and battery cover."
    )

    await user.type(screen.getByLabelText("Search device warranties"), "O")
    expect(
      screen.getByText("Saved snapshot: screen and battery cover.")
    ).toBeInTheDocument()
    expect(screen.getByText("Searching device warranties…")).toHaveAttribute(
      "role",
      "status"
    )
    expect(
      screen.queryByText(/loaded device warranties/)
    ).not.toBeInTheDocument()
    const stalePanel = previous.closest("[aria-busy]")
    expect(stalePanel).toHaveAttribute("aria-busy", "true")
    expect(stalePanel).toHaveAttribute("inert")

    await waitFor(() =>
      expect(
        screen.queryByText("Searching device warranties…")
      ).not.toBeInTheDocument()
    )
  })

  it("resets the cursor when filters change after paging", async () => {
    const { snapshotPageCalls } = installFetch({ snapshotPageSize: 2 })
    const user = userEvent.setup()
    renderWarrantyWorkspace()

    await screen.findByRole("button", { name: /111111111111111.*Open/ })
    await user.click(screen.getByRole("tab", { name: "Device warranties" }))
    expect(
      await screen.findByText("Saved snapshot: screen and battery cover.")
    ).toBeInTheDocument()
    await user.click(
      screen.getByRole("button", { name: "Load more warranties" })
    )
    expect(
      await screen.findByText("Saved expired snapshot coverage.")
    ).toBeInTheDocument()
    expect(
      snapshotPageCalls.filter((url) => url.includes("cursor="))
    ).toHaveLength(1)

    await user.type(
      screen.getByLabelText("Search device warranties"),
      "expired"
    )
    await waitFor(() =>
      expect(
        screen.queryByText("Searching device warranties…")
      ).not.toBeInTheDocument()
    )
    expect(
      await screen.findByText("Older expired snapshot for the same device.")
    ).toBeInTheDocument()
    const filteredCalls = snapshotPageCalls.filter((url) =>
      url.includes("search=expired")
    )
    expect(filteredCalls.length).toBeGreaterThan(0)
    expect(filteredCalls.every((url) => !url.includes("cursor="))).toBe(true)
  })

  it("locks slow page loads and retries failures without losing loaded warranties", async () => {
    const { releaseCursorPages } = installFetch({
      snapshotPageSize: 2,
      failSnapshotPages: 1,
      holdCursorPages: true,
    })
    const user = userEvent.setup()
    renderWarrantyWorkspace()

    await screen.findByRole("button", { name: /111111111111111.*Open/ })
    await user.click(screen.getByRole("tab", { name: "Device warranties" }))
    expect(
      await screen.findByText("Saved snapshot: screen and battery cover.")
    ).toBeInTheDocument()

    await user.click(
      screen.getByRole("button", { name: "Load more warranties" })
    )
    const loadingButton = await screen.findByRole("button", {
      name: /Loading warranties/,
    })
    expect(loadingButton).toBeDisabled()
    expect(
      screen.getByText("Saved snapshot: screen and battery cover.")
    ).toBeInTheDocument()
    releaseCursorPages()
    expect(
      await screen.findByText("Saved expired snapshot coverage.")
    ).toBeInTheDocument()
    expect(screen.getByText(/4 loaded device warranties/)).toBeInTheDocument()

    await user.click(
      screen.getByRole("button", { name: "Load more warranties" })
    )
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "More warranties could not be loaded. Use Load more warranties to retry."
    )
    expect(
      screen.getByText("Saved expired snapshot coverage.")
    ).toBeInTheDocument()

    await user.click(
      screen.getByRole("button", { name: "Load more warranties" })
    )
    expect(
      await screen.findByText("Deep archive active snapshot.")
    ).toBeInTheDocument()
    expect(
      screen.queryByText("More warranties could not be loaded")
    ).not.toBeInTheDocument()
  })

  it("initializes status from the selected claim and resets between claims", async () => {
    const { patched } = installFetch()
    const user = userEvent.setup()
    renderWarrantyWorkspace()

    await user.click(
      await screen.findByRole("button", { name: /111111111111111.*Open/ })
    )
    await user.click(screen.getByRole("button", { name: "Update status" }))
    expect(screen.getByLabelText("Claim status")).toHaveTextContent("Open")
    await user.click(screen.getByLabelText("Claim status"))
    await user.click(await screen.findByRole("option", { name: "Reviewed" }))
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

  it("shows matching claims without action until an explicit selection, then patches the correct claim", async () => {
    const { patched } = installFetch()
    const user = userEvent.setup()
    renderWarrantyWorkspace()

    const closedClaim = await screen.findByRole("button", {
      name: /SERIAL-EXPIRED-9.*Closed/,
    })
    await user.click(closedClaim)
    expect(
      screen.getByRole("button", { name: "Update status" })
    ).toBeInTheDocument()

    await user.type(screen.getByLabelText("Search claim notes"), "flicker")
    const matchingClaim = await screen.findByRole("button", {
      name: /111111111111111.*Open/,
    })
    expect(matchingClaim).toHaveAttribute("aria-expanded", "false")
    expect(
      screen.queryByRole("button", { name: "Update status" })
    ).not.toBeInTheDocument()

    await user.click(matchingClaim)
    expect(matchingClaim).toHaveAttribute("aria-expanded", "true")
    await user.click(screen.getByRole("button", { name: "Update status" }))
    expect(screen.getByLabelText("Claim status")).toHaveTextContent("Open")
    await user.click(screen.getByLabelText("Claim status"))
    await user.click(await screen.findByRole("option", { name: "Reviewed" }))
    await user.click(screen.getByRole("button", { name: "Update claim" }))
    await waitFor(() =>
      expect(patched).toEqual([{ id: "c1", status: "noted" }])
    )
  })

  it("keeps policy creation restricted while claim actions remain available to staff", async () => {
    authState.role = "cashier"
    installFetch()
    const user = userEvent.setup()
    renderWarrantyWorkspace()

    expect(
      await screen.findByRole("button", { name: "Record claim note" })
    ).toBeInTheDocument()
    await user.click(
      await screen.findByRole("button", { name: /111111111111111.*Open/ })
    )
    expect(
      screen.getByRole("button", { name: "Update status" })
    ).toBeInTheDocument()
    expect(screen.queryByText("New warranty terms")).not.toBeInTheDocument()
  })

  it("keeps technical copy out of every tab and links policies back to Settings Warranty", async () => {
    installFetch()
    const user = userEvent.setup()
    renderWarrantyWorkspace()

    const banned = [
      "Server truth",
      "provisional",
      "Provisional",
      "Idempotency",
      "pilot",
      "Pilot",
    ]
    const expectPlainCopy = () => {
      for (const word of banned) {
        expect(
          screen.queryByText(word, { exact: false })
        ).not.toBeInTheDocument()
      }
    }

    await screen.findByRole("button", { name: /111111111111111.*Open/ })
    expectPlainCopy()

    await user.click(screen.getByRole("tab", { name: "Device warranties" }))
    await screen.findByText("Saved snapshot: screen and battery cover.")
    expectPlainCopy()

    await user.click(screen.getByRole("tab", { name: "Warranty terms" }))
    await screen.findByText("Standard device cover")
    expectPlainCopy()
    const backLink = screen.getByRole("link", { name: "Settings › Warranty" })
    expect(backLink.getAttribute("href")).toContain("section=warranty")
  })

  it("tells staff who can add policies when none exist", async () => {
    authState.role = "cashier"
    const saved = [...policies]
    policies.length = 0
    try {
      installFetch()
      const user = userEvent.setup()
      renderWarrantyWorkspace()
      await user.click(
        await screen.findByRole("tab", { name: "Warranty terms" })
      )
      expect(await screen.findByText("No warranty terms")).toBeInTheDocument()
      expect(
        screen.getByText(
          "No warranty terms yet. Only the owner or accountant can add them."
        )
      ).toBeInTheDocument()
    } finally {
      policies.push(...saved)
    }
  })

  it("validates the policies deep link tab and falls back to Claims", () => {
    expect(validateWarrantySearch({ tab: "policies" })).toEqual({
      tab: "policies",
    })
    expect(validateWarrantySearch({})).toEqual({ tab: undefined })
    expect(validateWarrantySearch({ tab: "claims-table" })).toEqual({
      tab: undefined,
    })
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
      await screen.findByText("Saved snapshot: screen and battery cover.")
    ).toBeInTheDocument()
    await openFilters(user)
    await user.click(screen.getByLabelText("Filter device warranty status"))
    for (const option of ["None", "Active", "Expired", "Voided"]) {
      expect(
        await screen.findByRole("option", { name: option })
      ).toBeInTheDocument()
    }
    await user.click(await screen.findByRole("option", { name: "Expired" }))
    expect(
      await screen.findByText("Saved expired snapshot coverage.")
    ).toBeInTheDocument()
    expect(
      screen.queryByText("Saved snapshot: screen and battery cover.")
    ).not.toBeInTheDocument()

    await user.click(screen.getByRole("tab", { name: "Warranty terms" }))
    await openFilters(user)
    expect(screen.getByLabelText("Search warranty terms")).toHaveValue("")
    expect(
      screen.getByLabelText("Filter warranty terms status")
    ).toHaveTextContent("All")
    await user.click(screen.getByLabelText("Filter warranty terms status"))
    await user.click(await screen.findByRole("option", { name: "Inactive" }))
    expect(screen.getByText("No matching warranty terms")).toBeInTheDocument()
    // Close the Filters popover so its Clear filters cannot shadow this one.
    await user.keyboard("{Escape}")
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

  it("mounts cost-free device identity on the devices tab", async () => {
    installFetch()
    const user = userEvent.setup()
    renderWarrantyWorkspace()

    await screen.findByRole("button", { name: /111111111111111.*Open/ })
    await user.click(screen.getByRole("tab", { name: "Device warranties" }))
    expect(
      await screen.findByText("Saved snapshot: screen and battery cover.")
    ).toBeInTheDocument()
    expect(screen.queryByText("120.00")).not.toBeInTheDocument()
    expect(screen.queryByText("150.00")).not.toBeInTheDocument()
    expect(screen.queryByText("999.00")).not.toBeInTheDocument()
    expect(screen.queryByText("1199.00")).not.toBeInTheDocument()
    expect(screen.queryByText(/acquisition cost/i)).not.toBeInTheDocument()
  })

  it("retains the selected snapshot across search clear, nonmatching search and paging", async () => {
    // 205 bulk + 6 base snapshots: the target sits beyond record 200.
    const { created, snapshotPageCalls } = installFetch({ bulkActives: 205 })
    const user = userEvent.setup()
    renderWarrantyWorkspace()

    await screen.findByRole("button", { name: /111111111111111.*Open/ })
    await user.click(screen.getByRole("button", { name: "Record claim note" }))
    await user.click(screen.getByLabelText("Device warranty"))
    expect(
      await screen.findByRole("option", { name: /BULK-IMEI-0/ })
    ).toBeInTheDocument()
    await user.type(
      screen.getByLabelText("Search active warranties"),
      "PAGE2-TARGET-555"
    )
    await waitFor(
      () =>
        expect(
          snapshotPageCalls.some((url) =>
            url.includes(`search=${encodeURIComponent("PAGE2-TARGET-555")}`)
          )
        ).toBe(true),
      { timeout: 8000 }
    )
    await user.click(screen.getByLabelText("Device warranty"))
    const targetOption = await screen.findByRole(
      "option",
      { name: /PAGE2-TARGET-555/ },
      { timeout: 8000 }
    )
    await user.click(targetOption)
    expect(screen.getByLabelText("Device warranty")).toHaveTextContent(
      /PAGE2-TARGET-555/
    )
    await user.type(
      screen.getByLabelText("Claim note"),
      "Beyond two hundred fault"
    )
    await user.click(screen.getByRole("button", { name: "Review claim" }))
    expect(
      screen.getByRole("heading", { name: "Review claim note" })
    ).toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Back" }))

    // Clearing search replaces pages with an unfiltered first page that omits
    // the target; the explicit selection, draft and Review must survive.
    await user.clear(screen.getByLabelText("Search active warranties"))
    expect(screen.getByLabelText("Device warranty")).toHaveTextContent(
      /PAGE2-TARGET-555/
    )
    expect(screen.getByLabelText("Claim note")).toHaveValue(
      "Beyond two hundred fault"
    )
    await user.click(
      await screen.findByRole("button", { name: "Load more warranties" })
    )
    await user.click(screen.getByLabelText("Device warranty"))
    expect(
      await screen.findByRole("option", { name: /BULK-IMEI-50/ })
    ).toBeInTheDocument()
    await user.keyboard("{Escape}")
    expect(screen.getByLabelText("Device warranty")).toHaveTextContent(
      /PAGE2-TARGET-555/
    )
    await user.click(screen.getByRole("button", { name: "Review claim" }))
    expect(screen.getByText(/PAGE2-TARGET-555/)).toBeInTheDocument()
    expect(screen.getByText(/Page-two target coverage\./)).toBeInTheDocument()
    expect(screen.getByText("Beyond two hundred fault")).toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Back" }))

    // A nonmatching search leaves the retained choice as the only option.
    await user.type(
      screen.getByLabelText("Search active warranties"),
      "zzz-no-match"
    )
    await waitFor(() =>
      expect(
        snapshotPageCalls.some((url) => url.includes("search=zzz-no-match"))
      ).toBe(true)
    )
    await user.click(screen.getByLabelText("Device warranty"))
    expect(
      await screen.findAllByRole("option", { name: /PAGE2-TARGET-555/ })
    ).toHaveLength(1)
    await user.keyboard("{Escape}")
    expect(screen.getByLabelText("Device warranty")).toHaveTextContent(
      /PAGE2-TARGET-555/
    )
    await user.click(screen.getByRole("button", { name: "Review claim" }))
    expect(screen.getByText(/PAGE2-TARGET-555/)).toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Save claim" }))

    await waitFor(() =>
      expect(created).toEqual([
        { warranty_id: "w-target", notes: "Beyond two hundred fault" },
      ])
    )
    const filteredCall = snapshotPageCalls.find((url) =>
      url.includes(`search=${encodeURIComponent("PAGE2-TARGET-555")}`)
    )
    expect(filteredCall).toBeDefined()
    expect(filteredCall).not.toContain("cursor=")
  }, 30000)

  it("retains the draft and selection when the server rejects a now-inactive snapshot", async () => {
    const { created } = installFetch({
      includeRejected: true,
      rejectWarrantyIds: ["w-rejected"],
    })
    const user = userEvent.setup()
    renderWarrantyWorkspace()

    await screen.findByRole("button", { name: /111111111111111.*Open/ })
    await user.click(screen.getByRole("button", { name: "Record claim note" }))
    await user.click(screen.getByLabelText("Device warranty"))
    await user.click(await screen.findByRole("option", { name: /REJECT-ME-1/ }))
    await user.type(screen.getByLabelText("Claim note"), "Will be rejected")
    await user.click(screen.getByRole("button", { name: "Review claim" }))
    await user.click(screen.getByRole("button", { name: "Save claim" }))

    expect(await screen.findByRole("alert")).toHaveTextContent(
      /no longer active/
    )
    expect(created).toHaveLength(0)
    await user.click(screen.getByRole("button", { name: "Back" }))
    expect(screen.getByLabelText("Device warranty")).toHaveTextContent(
      /REJECT-ME-1/
    )
    expect(screen.getByLabelText("Claim note")).toHaveValue("Will be rejected")

    // Correct by explicitly replacing the selection, then save succeeds.
    await user.click(screen.getByLabelText("Device warranty"))
    await user.click(
      await screen.findByRole("option", { name: /222222222222222/ })
    )
    await user.click(screen.getByRole("button", { name: "Review claim" }))
    await user.click(screen.getByRole("button", { name: "Save claim" }))
    await waitFor(() =>
      expect(created).toEqual([
        { warranty_id: "w1", notes: "Will be rejected" },
      ])
    )
    expect(
      await screen.findByText("Claim note saved", {
        selector: "[data-slot='alert-title']",
      })
    ).toBeInTheDocument()
  })

  it("keeps the picker choice and draft through slow loads and page retry", async () => {
    const { created, releaseCursorPages } = installFetch({
      snapshotPageSize: 1,
      holdCursorPages: true,
      failSnapshotPages: 1,
    })
    const user = userEvent.setup()
    renderWarrantyWorkspace()

    await screen.findByRole("button", { name: /111111111111111.*Open/ })
    await user.click(screen.getByRole("button", { name: "Record claim note" }))
    await user.click(screen.getByLabelText("Device warranty"))
    await user.click(
      await screen.findByRole("option", { name: /222222222222222/ })
    )
    await user.type(screen.getByLabelText("Claim note"), "Slow draft")

    await user.click(
      screen.getByRole("button", { name: "Load more warranties" })
    )
    const loadingButton = await screen.findByRole("button", {
      name: /Loading warranties/,
    })
    expect(loadingButton).toBeDisabled()
    expect(screen.getByLabelText("Device warranty")).toHaveTextContent(
      /222222222222222/
    )
    expect(screen.getByLabelText("Claim note")).toHaveValue("Slow draft")
    releaseCursorPages()
    await waitFor(() =>
      expect(
        screen.queryByRole("button", { name: /Loading warranties/ })
      ).not.toBeInTheDocument()
    )
    expect(screen.getByLabelText("Device warranty")).toHaveTextContent(
      /222222222222222/
    )

    await user.click(
      screen.getByRole("button", { name: "Load more warranties" })
    )
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "More warranties could not be loaded. Use Load more warranties to retry."
    )
    expect(screen.getByLabelText("Device warranty")).toHaveTextContent(
      /222222222222222/
    )
    expect(screen.getByLabelText("Claim note")).toHaveValue("Slow draft")

    await user.click(
      screen.getByRole("button", { name: "Load more warranties" })
    )
    await waitFor(() =>
      expect(
        screen.queryByText("More warranties could not be loaded")
      ).not.toBeInTheDocument()
    )
    await user.click(screen.getByRole("button", { name: "Review claim" }))
    expect(screen.getByText(/222222222222222/)).toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Save claim" }))
    await waitFor(() =>
      expect(created).toEqual([{ warranty_id: "w1", notes: "Slow draft" }])
    )
  })

  it("keeps devices and picker snapshot caches separate for colliding filters", async () => {
    // Devices search "claim:active" with status "all" previously serialized
    // to the same key as picker search "all" with forced status "active".
    // Both consumers mounted must fetch with their own params and caches.
    const { snapshotPageCalls } = installFetch()
    const user = userEvent.setup()
    renderWarrantyWorkspace()

    await screen.findByRole("button", { name: /111111111111111.*Open/ })
    await user.click(screen.getByRole("tab", { name: "Device warranties" }))
    expect(
      await screen.findByText("Saved snapshot: screen and battery cover.")
    ).toBeInTheDocument()
    await user.type(
      screen.getByLabelText("Search device warranties"),
      "claim:active"
    )
    expect(
      await screen.findByText("No matching device warranties")
    ).toBeInTheDocument()

    await user.click(screen.getByRole("button", { name: "Record claim note" }))
    await user.type(screen.getByLabelText("Search active warranties"), "all")
    await waitFor(() =>
      expect(
        snapshotPageCalls.some(
          (url) => url.includes("search=all") && url.includes("status=active")
        )
      ).toBe(true)
    )
    const devicesCall = snapshotPageCalls.find((url) =>
      url.includes(`search=${encodeURIComponent("claim:active")}`)
    )
    expect(devicesCall).toBeDefined()
    expect(devicesCall).not.toContain("status=")

    // Each consumer holds its own results: the devices tab keeps its empty
    // filtered result while the picker reloads unfiltered actives on clear.
    await user.clear(screen.getByLabelText("Search active warranties"))
    await user.click(screen.getByLabelText("Device warranty"))
    expect(
      await screen.findByRole("option", { name: /222222222222222/ })
    ).toBeInTheDocument()
  })

  it("retains a filtered-out beyond-200 target when the server rejects the save", async () => {
    // 205 bulk + 6 base snapshots: w-target sits beyond record 200 and the
    // server rejects its POST. Existing success case stays separate.
    const { created, snapshotPageCalls } = installFetch({
      bulkActives: 205,
      rejectWarrantyIds: ["w-target"],
    })
    const user = userEvent.setup()
    renderWarrantyWorkspace()

    await screen.findByRole("button", { name: /111111111111111.*Open/ })
    await user.click(screen.getByRole("button", { name: "Record claim note" }))
    await user.click(screen.getByLabelText("Device warranty"))
    // Search only once the picker has opened; while it is still opening the
    // rest of the sheet ignores pointer input.
    expect(
      await screen.findByRole("option", { name: /BULK-IMEI-0/ })
    ).toBeInTheDocument()
    await user.type(
      screen.getByLabelText("Search active warranties"),
      "PAGE2-TARGET-555"
    )
    await waitFor(() =>
      expect(
        snapshotPageCalls.some((url) =>
          url.includes(`search=${encodeURIComponent("PAGE2-TARGET-555")}`)
        )
      ).toBe(true)
    )
    // Typing closed the picker. Reopen it only once it has finished closing:
    // a closing popup ignores pointer input, which a busy run can still hit.
    await waitFor(() =>
      expect(screen.queryByRole("listbox")).not.toBeInTheDocument()
    )
    await user.click(screen.getByLabelText("Device warranty"))
    await user.click(
      await screen.findByRole(
        "option",
        { name: /PAGE2-TARGET-555/ },
        { timeout: 8000 }
      )
    )
    await user.type(
      screen.getByLabelText("Claim note"),
      "Condemned beyond two hundred"
    )
    await user.click(screen.getByRole("button", { name: "Review claim" }))
    expect(
      screen.getByRole("heading", { name: "Review claim note" })
    ).toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Back" }))

    // Clear search and page: unfiltered rows replace pages while the
    // filtered-out target selection, facts and draft stay intact.
    await user.clear(screen.getByLabelText("Search active warranties"))
    expect(screen.getByLabelText("Device warranty")).toHaveTextContent(
      /PAGE2-TARGET-555/
    )
    await user.click(
      await screen.findByRole("button", { name: "Load more warranties" })
    )
    await user.click(screen.getByLabelText("Device warranty"))
    expect(
      await screen.findByRole("option", { name: /BULK-IMEI-50/ })
    ).toBeInTheDocument()
    expect(
      (await screen.findAllByRole("option", { name: /PAGE2-TARGET-555/ }))
        .length
    ).toBe(1)
    await user.keyboard("{Escape}")
    await user.click(screen.getByRole("button", { name: "Review claim" }))
    expect(screen.getByText(/PAGE2-TARGET-555/)).toBeInTheDocument()
    expect(screen.getByText(/Page-two target coverage\./)).toBeInTheDocument()
    expect(screen.getByText("Condemned beyond two hundred")).toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Save claim" }))

    expect(await screen.findByRole("alert")).toHaveTextContent(
      /no longer active/
    )
    expect(created).toHaveLength(0)
    await user.click(screen.getByRole("button", { name: "Back" }))
    expect(screen.getByLabelText("Device warranty")).toHaveTextContent(
      /PAGE2-TARGET-555/
    )
    expect(screen.getByLabelText("Claim note")).toHaveValue(
      "Condemned beyond two hundred"
    )

    // Explicit replacement with a loaded active snapshot saves cleanly.
    await user.click(screen.getByLabelText("Device warranty"))
    expect(screen.getByLabelText("Device warranty")).toHaveTextContent(
      /PAGE2-TARGET-555/
    )
    await waitFor(() =>
      expect(
        screen.getAllByRole("option", { name: /BULK-IMEI-0/ }).length
      ).toBe(1)
    )
    await user.click(await screen.findByRole("option", { name: /BULK-IMEI-0/ }))
    expect(screen.getByLabelText("Device warranty")).toHaveTextContent(
      /BULK-IMEI-0/
    )
    await user.click(screen.getByRole("button", { name: "Review claim" }))
    await user.click(screen.getByRole("button", { name: "Save claim" }))
    await waitFor(() =>
      expect(created).toEqual([
        {
          warranty_id: "w-bulk-0",
          notes: "Condemned beyond two hundred",
        },
      ])
    )
    expect(
      await screen.findByText("Claim note saved", {
        selector: "[data-slot='alert-title']",
      })
    ).toBeInTheDocument()
  }, 30000)
})
