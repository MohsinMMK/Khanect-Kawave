import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
  useNavigate,
} from "@tanstack/react-router"
import { render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test"

import { useBatchedSearchPatch } from "@/lib/route-search"
import type { Role, WarrantyClaim } from "@/lib/types"

import {
  validateWarrantySearch,
  type WarrantySearch,
} from "./warranty-register-search"
import { WarrantyWorkspace } from "./warranty-workspace"
import { openToolbarSearch } from "@/test/toolbar-search"

const authState = { role: "accountant" as Role }

vi.mock("@/lib/auth", () => ({
  useOptionalAuthUser: () => null,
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
    version: 1,
  },
  {
    id: "c2",
    warranty_id: "w2",
    document_id: null,
    status: "closed",
    notes: "Serial inspection logged.",
    version: 1,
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
  failWarrantyLookups?: number
}) {
  const { devices, snapshots } = fixtureStore({
    bulkActives: options?.bulkActives,
    includeRejected: options?.includeRejected,
  })
  let claims = initialClaims.map((claim) => ({ ...claim }))
  const created: { warranty_id: string; notes: string }[] = []
  const patched: { id: string; body: unknown }[] = []
  const snapshotPageCalls: string[] = []
  const requested: string[] = []
  let remainingPageFailures = options?.failSnapshotPages ?? 0
  let remainingLookupFailures = options?.failWarrantyLookups ?? 0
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
        // The pager's limit, held down to the server cap a test sets.
        const requested = Number(params.get("limit") ?? 50)
        const limit = Math.min(
          requested,
          options?.snapshotPageSize ?? requested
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
        patched.push({ id, body: payload })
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
            snapshot.sale_document_id ?? "",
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
      // A device warranty opened from a link, outside the loaded rows.
      const warrantyMatch = url.match(/\/api\/device-warranties\/([^/?]+)$/)
      if (warrantyMatch) {
        if (remainingLookupFailures > 0) {
          remainingLookupFailures -= 1
          return json(
            { error: { code: "unavailable", message: "lookup failed" } },
            503
          )
        }
        const id = decodeURIComponent(warrantyMatch[1])
        const snapshot = snapshots.find((item) => item.id === id)
        if (!snapshot)
          return json(
            {
              error: {
                code: "not_found",
                message: "This device warranty could not be found.",
              },
            },
            404
          )
        return json({
          snapshot: projectSnapshot(snapshot),
          device: projectDevice(
            devices.find((item) => item.id === snapshot.device_id)
          ),
        })
      }
      const deviceMatch = url.match(/\/api\/devices\/([^/?]+)$/)
      const linkedDevice = devices.find((item) => item.id === deviceMatch?.[1])
      if (linkedDevice)
        return json({
          ...linkedDevice,
          warranties: snapshots
            .filter((snapshot) => snapshot.device_id === linkedDevice.id)
            .map(projectSnapshot),
        })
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

function renderWarrantyWorkspace(path = "/warranties") {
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
    validateSearch: validateWarrantySearch,
    component: function WarrantiesFixture() {
      const search: WarrantySearch = warrantiesRoute.useSearch()
      const navigate = useNavigate()
      // Batched like the app route, so a tab change and its cleared search
      // land in one address change.
      const writeSearch = useBatchedSearchPatch<WarrantySearch>(
        (patch) =>
          void navigate({
            to: "/warranties",
            search: (previous: Record<string, unknown>) => ({
              ...(previous as WarrantySearch),
              ...patch,
            }),
            replace: true,
          })
      )
      return <WarrantyWorkspace search={search} onSearchChange={writeSearch} />
    },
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
  const devicesRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: "/devices",
    component: () => <p>Devices</p>,
  })
  const settingsRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: "/settings/$section",
    component: () => <p>Settings</p>,
  })
  const router = createRouter({
    routeTree: rootRoute.addChildren([
      warrantiesRoute,
      documentRoute,
      deviceRoute,
      devicesRoute,
      settingsRoute,
    ]),
    history: createMemoryHistory({ initialEntries: [path] }),
  })
  const view = render(<RouterProvider router={router} />)
  return Object.assign(view, { router })
}

/* Row and page names ------------------------------------------------------ */

/** A register row's open button: "Open <device>, <status>". */
const OPEN_CLAIM = "Open IMEI 111111111111111, Open"
const OPEN_CLOSED_CLAIM = "Open Serial SERIAL-EXPIRED-9, Closed"
const OPEN_OLD_WARRANTY = "Open IMEI OLD-ARCHIVE-777, Active warranty"
const CLAIM_PAGE = "IMEI 111111111111111, claim note page"
const CLOSED_CLAIM_PAGE = "Serial SERIAL-EXPIRED-9, claim note page"
const OLD_WARRANTY_PAGE = "IMEI OLD-ARCHIVE-777, device warranty page"
/** A device warranty's peek before (or without) its record. */
const UNLOADED_WARRANTY_PAGE = "Device warranty, device warranty page"
const LAYOUT_KEY = "kawave.warranties.sheet-layout"

/** Waits until the named side peek has slid away. */
async function peekClosed(name: string) {
  await waitFor(() =>
    expect(
      screen.queryByRole("complementary", { name })
    ).not.toBeInTheDocument()
  )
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
    vi.restoreAllMocks()
    // Saved views and the open view, kept per browser and per tab.
    window.localStorage.clear()
    window.sessionStorage.clear()
  })

  it("searches claims on the server, filters them by view and reads saved coverage", async () => {
    const { requested } = installFetch()
    const user = userEvent.setup()
    renderWarrantyWorkspace()

    expect(
      await screen.findByRole("table", { name: "All claim notes" })
    ).toBeInTheDocument()
    await user.click(await screen.findByRole("button", { name: OPEN_CLAIM }))
    const peek = await screen.findByRole("complementary", { name: CLAIM_PAGE })
    expect(
      await within(peek).findByText("Saved snapshot: screen and battery cover.")
    ).toBeInTheDocument()
    expect(within(peek).getAllByText("222222222222222").length).toBeGreaterThan(
      0
    )
    expect(
      screen.queryByText("Current policy wording changed after the sale.")
    ).not.toBeInTheDocument()
    await user.click(within(peek).getByRole("button", { name: "Close" }))
    await peekClosed(CLAIM_PAGE)

    // The server answers the search; the earlier rows stay until it has.
    const search = await openToolbarSearch(user, "Search claim notes")
    await user.type(search, "esim")
    await waitFor(() =>
      expect(
        screen.queryByRole("button", { name: OPEN_CLOSED_CLAIM })
      ).not.toBeInTheDocument()
    )
    expect(screen.getByRole("button", { name: OPEN_CLAIM })).toBeInTheDocument()

    // A match on the sale is not dropped by a second filter in the page.
    await user.clear(search)
    await user.type(search, "sale-1")
    await waitFor(() =>
      expect(
        requested.some(
          (url) =>
            url.includes("/api/warranty-claims/page") &&
            url.includes("search=sale-1")
        )
      ).toBe(true)
    )
    expect(
      await screen.findByRole("button", { name: OPEN_CLAIM })
    ).toBeInTheDocument()

    // The Closed view asks the server for closed claim notes only.
    await user.clear(search)
    await user.click(screen.getByRole("button", { name: "Closed" }))
    expect(screen.getByRole("button", { name: "Closed" })).toHaveAttribute(
      "aria-current",
      "page"
    )
    await waitFor(() =>
      expect(
        requested.some(
          (url) =>
            url.includes("/api/warranty-claims/page") &&
            url.includes("status=closed")
        )
      ).toBe(true)
    )
    await user.click(
      await screen.findByRole("button", { name: OPEN_CLOSED_CLAIM })
    )
    const closed = await screen.findByRole("complementary", {
      name: CLOSED_CLAIM_PAGE,
    })
    expect(
      await within(closed).findByText("Saved expired snapshot coverage.")
    ).toBeInTheDocument()
    expect(within(closed).getAllByText("Expired").length).toBeGreaterThan(0)
  })

  it("starts a claim from a device warranty without a false discard prompt, then records one", async () => {
    const { created, requested } = installFetch()
    const user = userEvent.setup()
    renderWarrantyWorkspace()

    await screen.findByRole("button", { name: OPEN_CLAIM })
    await user.click(screen.getByRole("tab", { name: "Device warranties" }))
    await user.click(
      await screen.findByRole("button", { name: OPEN_OLD_WARRANTY })
    )
    const warranty = await screen.findByRole("complementary", {
      name: OLD_WARRANTY_PAGE,
    })
    await user.click(
      within(warranty).getByRole("button", { name: "New claim note" })
    )
    expect(await screen.findByLabelText("Device warranty")).toHaveTextContent(
      /OLD-ARCHIVE-777/
    )
    await waitFor(() => expect(screen.getAllByRole("dialog")).toHaveLength(1))
    await peekClosed(OLD_WARRANTY_PAGE)
    // The warranty chosen before the form opened is not a change.
    await user.keyboard("{Escape}")
    await waitFor(() =>
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument()
    )
    expect(
      screen.queryByText("Discard unsaved changes?")
    ).not.toBeInTheDocument()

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
    expect(
      within(screen.getByRole("dialog")).getByText(
        "Saved snapshot: screen and battery cover."
      )
    ).toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Save claim note" }))

    await waitFor(() =>
      expect(created).toEqual([
        { warranty_id: "w1", notes: "Display flicker after charging" },
      ])
    )
    // The saved claim note opens in the side peek, its status in place.
    const saved = await screen.findByRole("complementary", {
      name: CLAIM_PAGE,
    })
    expect(
      await within(saved).findByRole("button", { name: "Status: Reviewed" })
    ).toBeInTheDocument()
    expect(legacyDeviceCalls(requested)).toHaveLength(0)
  })

  it("keeps the open device warranty in the address and shows it as a full page", async () => {
    const { requested } = installFetch()
    const user = userEvent.setup()
    const first = renderWarrantyWorkspace("/warranties?tab=devices")
    const openSearch = () =>
      first.router.state.location.search as WarrantySearch

    await user.click(
      await screen.findByRole("button", { name: OPEN_OLD_WARRANTY })
    )
    const peek = await screen.findByRole("complementary", {
      name: OLD_WARRANTY_PAGE,
    })
    expect(
      within(peek).getAllByText("Deep archive active snapshot.").length
    ).toBeGreaterThan(0)
    await waitFor(() => expect(openSearch().warranty).toBe("w-old"))
    // The peek's More menu offers the full page.
    await user.click(
      within(peek).getByRole("button", {
        name: "More for IMEI OLD-ARCHIVE-777",
      })
    )
    expect(
      await screen.findByRole("menuitemradio", { name: "Full page" })
    ).toBeInTheDocument()
    await user.keyboard("{Escape}")
    await waitFor(() =>
      expect(
        screen.queryByRole("menuitemradio", { name: "Full page" })
      ).not.toBeInTheDocument()
    )
    await user.click(within(peek).getByRole("button", { name: "Close" }))
    await waitFor(() => expect(openSearch().warranty).toBeUndefined())
    await peekClosed(OLD_WARRANTY_PAGE)
    expect(legacyDeviceCalls(requested)).toHaveLength(0)
    first.unmount()

    // A link from another view finds the warranty and, with Full page
    // chosen, shows it in place of the register.
    window.localStorage.setItem(LAYOUT_KEY, "page")
    const linked = renderWarrantyWorkspace("/warranties?warranty=w-old")
    expect(await screen.findByRole("heading", { level: 1 })).toHaveTextContent(
      "IMEI OLD-ARCHIVE-777"
    )
    expect(
      screen.getAllByText("Deep archive active snapshot.").length
    ).toBeGreaterThan(0)
    // The link loads that one warranty by id, not a capped recent list.
    expect(requested).toContain("/api/device-warranties/w-old")
    expect(
      requested.filter((url) => url.endsWith("/api/device-warranties"))
    ).toHaveLength(0)
    expect(legacyDeviceCalls(requested)).toHaveLength(0)
    expect(
      screen.queryByRole("complementary", { name: OLD_WARRANTY_PAGE })
    ).not.toBeInTheDocument()
    expect(
      screen.queryByRole("tab", { name: "Device warranties" })
    ).not.toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Back" }))
    await waitFor(() =>
      expect(
        (linked.router.state.location.search as WarrantySearch).warranty
      ).toBeUndefined()
    )
    expect(
      await screen.findByRole("tab", { name: "Device warranties" })
    ).toBeInTheDocument()
  })

  it("opens a linked warranty beyond the newest 200 by id in the side peek", async () => {
    const { requested } = installFetch({ bulkActives: 205 })
    renderWarrantyWorkspace("/warranties?warranty=w-old")

    const peek = await screen.findByRole("complementary", {
      name: OLD_WARRANTY_PAGE,
    })
    expect(
      (await within(peek).findAllByText("Deep archive active snapshot.")).length
    ).toBeGreaterThan(0)
    // The page's title field names the device.
    expect(within(peek).getByDisplayValue(/OLD-ARCHIVE-777/)).toBeVisible()
    expect(
      requested.filter((url) => url.includes("/api/device-warranties/w-old"))
    ).toHaveLength(1)
  })

  it("says a linked warranty the shop does not have was not found, in the peek and on the full page", async () => {
    const { requested } = installFetch()
    const peeked = renderWarrantyWorkspace("/warranties?warranty=w-missing")
    const peek = await screen.findByRole("complementary", {
      name: UNLOADED_WARRANTY_PAGE,
    })
    expect(
      await within(peek).findByText("Device warranty not found")
    ).toBeInTheDocument()
    expect(
      within(peek).getByText(
        "This device warranty could not be found. Search for its device in Device warranties."
      )
    ).toBeInTheDocument()
    expect(
      within(peek).queryByRole("button", { name: "Try again" })
    ).not.toBeInTheDocument()
    expect(requested).toContain("/api/device-warranties/w-missing")
    peeked.unmount()

    window.localStorage.setItem(LAYOUT_KEY, "page")
    renderWarrantyWorkspace("/warranties?warranty=w-missing")
    expect(
      await screen.findByText("Device warranty not found")
    ).toBeInTheDocument()
    expect(
      screen.queryByRole("complementary", { name: UNLOADED_WARRANTY_PAGE })
    ).not.toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Back" })).toBeInTheDocument()
  })

  it("says a linked claim note the shop does not have was not found, with nothing to try again", async () => {
    installFetch()
    renderWarrantyWorkspace("/warranties?claim=c-missing")

    const peek = await screen.findByRole("complementary", {
      name: "Claim note, claim note page",
    })
    expect(
      await within(peek).findByText("Claim note not found")
    ).toBeInTheDocument()
    expect(
      within(peek).getByText(
        "This claim note could not be found. Search for it in Claim notes."
      )
    ).toBeInTheDocument()
    expect(
      within(peek).queryByRole("button", { name: "Try again" })
    ).not.toBeInTheDocument()
  })

  it("lets a failed warranty link be tried again", async () => {
    installFetch({ failWarrantyLookups: 1 })
    const user = userEvent.setup()
    renderWarrantyWorkspace("/warranties?warranty=w-old")

    const peek = await screen.findByRole("complementary", {
      name: UNLOADED_WARRANTY_PAGE,
    })
    expect(
      await within(peek).findByText("Could not load device warranty")
    ).toBeInTheDocument()
    await user.click(within(peek).getByRole("button", { name: "Try again" }))
    // The same peek now names the device and shows its saved coverage.
    expect(
      (await within(peek).findAllByText("Deep archive active snapshot.")).length
    ).toBeGreaterThan(0)
    expect(peek).toHaveAccessibleName(OLD_WARRANTY_PAGE)
  })

  it("says when no active warranty matches the claim search and caps the note", async () => {
    installFetch()
    const user = userEvent.setup()
    renderWarrantyWorkspace()

    await screen.findByRole("button", { name: OPEN_CLAIM })
    await user.click(screen.getByRole("button", { name: "Record claim note" }))
    await user.type(
      await screen.findByLabelText("Search active warranties"),
      "NO-SUCH-DEVICE"
    )
    expect(
      await screen.findByText("No active warranties match this search.")
    ).toBeInTheDocument()
    expect(screen.getByLabelText("Claim note")).toHaveAttribute(
      "maxlength",
      "4000"
    )
  })

  it("finds old device warranties and picker choices by server search, without paging or costs", async () => {
    const { created, requested, snapshotPageCalls } = installFetch({
      bulkActives: 205,
    })
    const user = userEvent.setup()
    renderWarrantyWorkspace()

    await screen.findByRole("button", { name: OPEN_CLAIM })
    await user.click(screen.getByRole("tab", { name: "Device warranties" }))
    expect(
      await screen.findByText("Saved snapshot: screen and battery cover.")
    ).toBeInTheDocument()
    expect(
      screen.queryByText("Deep archive active snapshot.")
    ).not.toBeInTheDocument()
    await user.type(
      await openToolbarSearch(user, "Search device warranties"),
      "OLD-ARCHIVE-777"
    )
    expect(
      await screen.findByText("Deep archive active snapshot.")
    ).toBeInTheDocument()
    await waitFor(() =>
      expect(
        screen.queryByText("Saved snapshot: screen and battery cover.")
      ).not.toBeInTheDocument()
    )
    for (const cost of ["120.00", "150.00", "999.00", "1199.00"]) {
      expect(screen.queryByText(cost)).not.toBeInTheDocument()
    }
    expect(screen.queryByText(/acquisition cost/i)).not.toBeInTheDocument()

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
    await waitFor(() =>
      expect(screen.queryByRole("listbox")).not.toBeInTheDocument()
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
    expect(
      within(screen.getByRole("dialog")).getByText(/Page-two target coverage\./)
    ).toBeInTheDocument()
    expect(
      screen.queryByText("Current policy wording changed after the sale.")
    ).not.toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Save claim note" }))

    await waitFor(() =>
      expect(created).toEqual([
        { warranty_id: "w-target", notes: "Page-two device reported a fault" },
      ])
    )
    expect(
      snapshotPageCalls.filter((url) => url.includes("cursor="))
    ).toHaveLength(0)
    expect(legacyDeviceCalls(requested)).toHaveLength(0)
  })

  it("keeps device rows while a search settles, then shows one device's full history", async () => {
    const { snapshotPageCalls } = installFetch()
    const user = userEvent.setup()
    renderWarrantyWorkspace()

    await screen.findByRole("button", { name: OPEN_CLAIM })
    await user.click(screen.getByRole("tab", { name: "Device warranties" }))
    const previous = await screen.findByText("Saved expired snapshot coverage.")
    const register = screen.getByRole("region", { name: "Device warranties" })

    await user.type(
      await openToolbarSearch(user, "Search device warranties"),
      "111111111111111"
    )
    // The last rows stay in place (dimmed while busy), never a spinner.
    expect(previous).toBeInTheDocument()

    await waitFor(() =>
      expect(
        screen.queryByText("Saved expired snapshot coverage.")
      ).not.toBeInTheDocument()
    )
    await waitFor(() => expect(register).not.toHaveAttribute("aria-busy"))
    expect(
      screen.getByText("Older expired snapshot for the same device.")
    ).toBeInTheDocument()
    expect(
      screen.getByText("Saved snapshot: screen and battery cover.")
    ).toBeInTheDocument()
    const filteredCalls = snapshotPageCalls.filter((url) =>
      url.includes(`search=${encodeURIComponent("111111111111111")}`)
    )
    expect(filteredCalls.length).toBeGreaterThan(0)
    expect(filteredCalls.every((url) => !url.includes("cursor="))).toBe(true)
  })

  it("loads more device warranties, and a new search starts again from the first page", async () => {
    const { snapshotPageCalls } = installFetch({ snapshotPageSize: 2 })
    const user = userEvent.setup()
    renderWarrantyWorkspace()

    await screen.findByRole("button", { name: OPEN_CLAIM })
    await user.click(screen.getByRole("tab", { name: "Device warranties" }))
    expect(
      await screen.findByText("Saved snapshot: screen and battery cover.")
    ).toBeInTheDocument()
    expect(
      screen.queryByText("Saved expired snapshot coverage.")
    ).not.toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Load more" }))
    expect(
      await screen.findByText("Saved expired snapshot coverage.")
    ).toBeInTheDocument()
    expect(snapshotPageCalls.some((url) => url.includes("cursor="))).toBe(true)

    await user.type(
      await openToolbarSearch(user, "Search device warranties"),
      "expired"
    )
    await waitFor(() =>
      expect(
        screen.queryByText("Saved snapshot: screen and battery cover.")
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

  it("keeps the register, search and open record in the address; an older status link opens its view", async () => {
    expect(validateWarrantySearch({})).toEqual({})
    expect(
      validateWarrantySearch({ tab: "claims-table", status: "expired" })
    ).toEqual({})
    expect(
      validateWarrantySearch({
        tab: "devices",
        q: 111111111111111,
        status: "expired",
        claim: "c1",
      })
    ).toEqual({
      tab: "devices",
      q: "111111111111111",
      status: "expired",
      claim: "c1",
    })
    expect(validateWarrantySearch({ term: "policy-1" })).toEqual({
      term: "policy-1",
    })

    const { snapshotPageCalls } = installFetch()
    const user = userEvent.setup()
    const { router } = renderWarrantyWorkspace(
      "/warranties?tab=devices&q=OLD-ARCHIVE-777&status=active"
    )
    const address = () => router.state.location.search

    // The older link's status opens the Active view, then leaves the URL.
    expect(
      await screen.findByText("Deep archive active snapshot.")
    ).toBeInTheDocument()
    expect(
      screen.getByRole("tab", { name: "Device warranties" })
    ).toHaveAttribute("aria-selected", "true")
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Active" })).toHaveAttribute(
        "aria-current",
        "page"
      )
    )
    await waitFor(() =>
      expect(address()).toEqual({ tab: "devices", q: "OLD-ARCHIVE-777" })
    )
    expect(
      await openToolbarSearch(user, "Search device warranties")
    ).toHaveValue("OLD-ARCHIVE-777")
    await waitFor(() =>
      expect(
        snapshotPageCalls.some(
          (url) =>
            url.includes("search=OLD-ARCHIVE-777") &&
            url.includes("status=active")
        )
      ).toBe(true)
    )

    // A view filters on the server and stays out of the address.
    await user.click(screen.getByRole("button", { name: "Expired" }))
    await waitFor(() =>
      expect(
        snapshotPageCalls.some(
          (url) =>
            url.includes("search=OLD-ARCHIVE-777") &&
            url.includes("status=expired")
        )
      ).toBe(true)
    )
    expect(address()).toEqual({ tab: "devices", q: "OLD-ARCHIVE-777" })

    // A new register starts with no search.
    await user.click(screen.getByRole("tab", { name: "Warranty terms" }))
    await waitFor(() => expect(address()).toEqual({ tab: "policies" }))
    expect(
      screen.getByRole("button", { name: "Search warranty terms" })
    ).toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Inactive" }))
    expect(
      await screen.findByText("No matching warranty terms")
    ).toBeInTheDocument()
    expect(address()).toEqual({ tab: "policies" })

    // Opening terms keeps them in the address and shows them in the peek.
    await user.click(screen.getByRole("button", { name: "All warranty terms" }))
    await user.click(
      await screen.findByRole("button", {
        name: "Open Standard device cover, Active",
      })
    )
    await waitFor(() =>
      expect(address()).toEqual({ tab: "policies", term: "policy-1" })
    )
    const terms = await screen.findByRole("complementary", {
      name: "Standard device cover, warranty terms page",
    })
    await user.click(within(terms).getByRole("button", { name: "Close" }))
    await waitFor(() => expect(address()).toEqual({ tab: "policies" }))

    await user.click(screen.getByRole("tab", { name: "Claim notes" }))
    await waitFor(() => expect(address()).toEqual({}))
    await user.type(
      await openToolbarSearch(user, "Search claim notes"),
      "flicker"
    )
    await waitFor(() => expect(address()).toEqual({ q: "flicker" }))
  })

  it("changes a claim's status from its peek with the claim's version", async () => {
    const { patched } = installFetch()
    const user = userEvent.setup()
    renderWarrantyWorkspace()

    // A closed claim cannot be reopened, so its Status only shows.
    await user.click(
      await screen.findByRole("button", { name: OPEN_CLOSED_CLAIM })
    )
    const closed = await screen.findByRole("complementary", {
      name: CLOSED_CLAIM_PAGE,
    })
    expect(
      within(closed).queryByRole("button", { name: /^Status: / })
    ).not.toBeInTheDocument()
    await user.click(within(closed).getByRole("button", { name: "Close" }))
    await peekClosed(CLOSED_CLAIM_PAGE)

    // A search shows matches but changes nothing until a claim is opened.
    await user.type(
      await openToolbarSearch(user, "Search claim notes"),
      "flicker"
    )
    await waitFor(() =>
      expect(
        screen.queryByRole("button", { name: OPEN_CLOSED_CLAIM })
      ).not.toBeInTheDocument()
    )
    expect(patched).toHaveLength(0)
    await user.click(screen.getByRole("button", { name: OPEN_CLAIM }))
    const peek = await screen.findByRole("complementary", { name: CLAIM_PAGE })
    await user.click(
      await within(peek).findByRole("button", { name: "Status: Open" })
    )
    await user.click(
      await screen.findByRole("menuitemradio", { name: "Reviewed" })
    )

    await waitFor(() =>
      expect(patched).toEqual([
        { id: "c1", body: { expected_version: 1, status: "noted" } },
      ])
    )
    // The peek stays open on the claim, its status changed in place.
    expect(
      await within(peek).findByRole("button", { name: "Status: Reviewed" })
    ).toBeInTheDocument()
    expect(
      screen.getByRole("complementary", { name: CLAIM_PAGE })
    ).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "Done" })).toBeNull()
  })

  it("asks before closing a claim note and saves nothing on Keep open", async () => {
    const { patched } = installFetch()
    const user = userEvent.setup()
    renderWarrantyWorkspace()

    await user.click(await screen.findByRole("button", { name: OPEN_CLAIM }))
    const peek = await screen.findByRole("complementary", { name: CLAIM_PAGE })
    const chooseClosed = async () => {
      await user.click(
        await within(peek).findByRole("button", { name: "Status: Open" })
      )
      await user.click(
        await screen.findByRole("menuitemradio", { name: "Closed" })
      )
      return screen.findByRole("alertdialog", { name: "Close claim note?" })
    }

    await user.click(
      within(await chooseClosed()).getByRole("button", { name: "Keep open" })
    )
    expect(
      await within(peek).findByRole("button", { name: "Status: Open" })
    ).toBeInTheDocument()
    expect(patched).toHaveLength(0)

    await user.click(
      within(await chooseClosed()).getByRole("button", {
        name: "Close claim note",
      })
    )
    await waitFor(() =>
      expect(patched).toEqual([
        { id: "c1", body: { expected_version: 1, status: "closed" } },
      ])
    )
  })

  it("lets a cashier record and update claims but not add warranty terms", async () => {
    authState.role = "cashier"
    installFetch()
    const user = userEvent.setup()
    renderWarrantyWorkspace()

    expect(
      await screen.findByRole("button", { name: "Record claim note" })
    ).toBeInTheDocument()
    await user.click(await screen.findByRole("button", { name: OPEN_CLAIM }))
    const peek = await screen.findByRole("complementary", { name: CLAIM_PAGE })
    expect(
      await within(peek).findByRole("button", { name: "Status: Open" })
    ).toBeInTheDocument()
    // The device link opens the device's sheet on the register.
    expect(
      within(peek).getByRole("link", { name: "View device" })
    ).toHaveAttribute("href", "/devices?device=dev-1")
    await user.click(
      screen.getAllByRole("button", { name: "More warranty actions" })[0]
    )
    expect(await screen.findByRole("menu")).toBeInTheDocument()
    expect(
      screen.queryByRole("menuitem", { name: "New warranty terms" })
    ).not.toBeInTheDocument()
    expect(screen.queryByText("New warranty terms")).not.toBeInTheDocument()
  })

  it("links owners, and only owners, from warranty terms to Settings › Warranty", async () => {
    authState.role = "owner"
    installFetch()
    const user = userEvent.setup()
    const view = renderWarrantyWorkspace("/warranties?tab=policies")
    await user.click(
      (
        await screen.findAllByRole("button", { name: "More warranty actions" })
      )[0]
    )
    expect(
      await screen.findByRole("menuitem", { name: "Warranty settings" })
    ).toHaveAttribute("href", "/settings/warranty")
    view.unmount()

    authState.role = "accountant"
    renderWarrantyWorkspace("/warranties?tab=policies")
    await user.click(
      (
        await screen.findAllByRole("button", { name: "More warranty actions" })
      )[0]
    )
    expect(await screen.findByRole("menu")).toBeInTheDocument()
    expect(
      screen.queryByRole("menuitem", { name: "Warranty settings" })
    ).not.toBeInTheDocument()
  })

  it("keeps the picker choice and draft through slow pages, a page retry and a rejected save", async () => {
    const { created, releaseCursorPages } = installFetch({
      snapshotPageSize: 1,
      holdCursorPages: true,
      failSnapshotPages: 1,
      includeRejected: true,
      rejectWarrantyIds: ["w-rejected"],
    })
    const user = userEvent.setup()
    renderWarrantyWorkspace()

    await screen.findByRole("button", { name: OPEN_CLAIM })
    await user.click(screen.getByRole("button", { name: "Record claim note" }))
    await user.click(screen.getByLabelText("Device warranty"))
    await user.click(
      await screen.findByRole("option", { name: /222222222222222/ })
    )
    await user.type(screen.getByLabelText("Claim note"), "Slow draft")
    const keepsDraft = (identifier: RegExp) => {
      expect(screen.getByLabelText("Device warranty")).toHaveTextContent(
        identifier
      )
      expect(screen.getByLabelText("Claim note")).toHaveValue("Slow draft")
    }

    await user.click(
      screen.getByRole("button", { name: "Load more warranties" })
    )
    expect(
      await screen.findByRole("button", { name: /Loading warranties/ })
    ).toBeDisabled()
    keepsDraft(/222222222222222/)
    releaseCursorPages()
    await waitFor(() =>
      expect(
        screen.queryByRole("button", { name: /Loading warranties/ })
      ).not.toBeInTheDocument()
    )
    keepsDraft(/222222222222222/)

    await user.click(
      screen.getByRole("button", { name: "Load more warranties" })
    )
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "More warranties could not be loaded."
    )
    keepsDraft(/222222222222222/)
    await user.click(
      screen.getByRole("button", { name: "Load more warranties" })
    )
    await waitFor(() =>
      expect(screen.queryByRole("alert")).not.toBeInTheDocument()
    )
    keepsDraft(/222222222222222/)

    // The server turns down a warranty that is no longer active.
    await user.click(screen.getByLabelText("Device warranty"))
    await user.click(await screen.findByRole("option", { name: /REJECT-ME-1/ }))
    await user.click(screen.getByRole("button", { name: "Save claim note" }))
    expect(await screen.findByText(/no longer active/)).toBeInTheDocument()
    expect(created).toHaveLength(0)
    keepsDraft(/REJECT-ME-1/)

    await user.click(screen.getByLabelText("Device warranty"))
    await user.click(
      await screen.findByRole("option", { name: /222222222222222/ })
    )
    await user.click(screen.getByRole("button", { name: "Save claim note" }))
    await waitFor(() =>
      expect(created).toEqual([{ warranty_id: "w1", notes: "Slow draft" }])
    )
    const saved = await screen.findByRole("complementary", {
      name: CLAIM_PAGE,
    })
    expect(
      await within(saved).findByRole("button", { name: "Status: Reviewed" })
    ).toBeInTheDocument()
  })

  it("keeps a chosen warranty beyond record 200 through search, paging and a rejected save", async () => {
    // 205 bulk + 6 base snapshots: w-target sits beyond record 200 and the
    // server turns down its first save.
    const { created, snapshotPageCalls } = installFetch({
      bulkActives: 205,
      rejectWarrantyIds: ["w-target"],
    })
    const user = userEvent.setup()
    renderWarrantyWorkspace()
    const picker = () => screen.getByLabelText("Device warranty")
    const pickerClosed = () =>
      waitFor(() =>
        expect(screen.queryByRole("listbox")).not.toBeInTheDocument()
      )

    await screen.findByRole("button", { name: OPEN_CLAIM })
    await user.click(screen.getByRole("button", { name: "Record claim note" }))
    await user.click(picker())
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
    await pickerClosed()
    await user.click(picker())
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
    const keepsTarget = () => {
      expect(picker()).toHaveTextContent(/PAGE2-TARGET-555/)
      expect(screen.getByText(/Page-two target coverage\./)).toBeInTheDocument()
      expect(screen.getByLabelText("Claim note")).toHaveValue(
        "Condemned beyond two hundred"
      )
    }

    // Clearing the search and paging replace the list; the choice stays.
    await user.clear(screen.getByLabelText("Search active warranties"))
    keepsTarget()
    await user.click(
      await screen.findByRole("button", { name: "Load more warranties" })
    )
    await user.click(picker())
    expect(
      await screen.findByRole("option", { name: /BULK-IMEI-50/ })
    ).toBeInTheDocument()
    expect(
      await screen.findAllByRole("option", { name: /PAGE2-TARGET-555/ })
    ).toHaveLength(1)
    await user.keyboard("{Escape}")
    keepsTarget()

    // A search with no match leaves the chosen warranty as the only option.
    await user.type(
      screen.getByLabelText("Search active warranties"),
      "zzz-no-match"
    )
    await waitFor(() =>
      expect(
        snapshotPageCalls.some((url) => url.includes("search=zzz-no-match"))
      ).toBe(true)
    )
    await pickerClosed()
    await user.click(picker())
    expect(
      await screen.findAllByRole("option", { name: /PAGE2-TARGET-555/ })
    ).toHaveLength(1)
    await user.keyboard("{Escape}")
    keepsTarget()

    await user.click(screen.getByRole("button", { name: "Save claim note" }))
    expect(await screen.findByText(/no longer active/)).toBeInTheDocument()
    expect(created).toHaveLength(0)
    keepsTarget()

    // Replacing the choice with a loaded active warranty saves.
    await user.clear(screen.getByLabelText("Search active warranties"))
    await pickerClosed()
    await user.click(picker())
    await user.click(
      await screen.findByRole(
        "option",
        { name: /BULK-IMEI-0\b/ },
        { timeout: 8000 }
      )
    )
    expect(picker()).toHaveTextContent(/BULK-IMEI-0/)
    await user.click(screen.getByRole("button", { name: "Save claim note" }))
    await waitFor(() =>
      expect(created).toEqual([
        { warranty_id: "w-bulk-0", notes: "Condemned beyond two hundred" },
      ])
    )
    const saved = await screen.findByRole("complementary", {
      name: "IMEI BULK-IMEI-0, claim note page",
    })
    expect(
      await within(saved).findByRole("button", { name: "Status: Reviewed" })
    ).toBeInTheDocument()
    const filteredCall = snapshotPageCalls.find((url) =>
      url.includes(`search=${encodeURIComponent("PAGE2-TARGET-555")}`)
    )
    expect(filteredCall).not.toContain("cursor=")
  }, 30000)
})
