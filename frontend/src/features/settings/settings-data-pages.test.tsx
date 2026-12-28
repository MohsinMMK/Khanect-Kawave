import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router"
import { render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import type { ReactNode } from "react"
import { afterEach, describe, expect, it, vi } from "vite-plus/test"

import * as csvDownload from "@/lib/csv-download"

import { ActivityLogSection } from "./settings-activity"
import { DataSection } from "./settings-data"
import { NotificationChannels } from "./settings-notification-channels"
import { RolesSection } from "./settings-roles"
import { TrashSection } from "./settings-trash"

const owner = {
  id: "u-owner",
  role: "owner",
  capabilities: [],
  current_business: null,
}

vi.mock("@/lib/auth", async (original) => ({
  ...(await original<typeof import("@/lib/auth")>()),
  useAuth: () => ({ user: owner }),
  useOptionalAuthUser: () => owner,
}))

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  })
}

type Call = { url: string; method: string; body: unknown }

function stub(
  answer: (url: string, method: string, body: unknown) => Response
) {
  const calls: Call[] = []
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string, init?: RequestInit) => {
      const method = init?.method ?? "GET"
      const body = init?.body ? JSON.parse(init.body as string) : undefined
      calls.push({ url: input, method, body })
      return answer(input, method, body)
    })
  )
  return calls
}

function renderPage(page: ReactNode) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  const rootRoute = createRootRoute({
    component: () => (
      <QueryClientProvider client={queryClient}>{page}</QueryClientProvider>
    ),
  })
  const router = createRouter({
    routeTree: rootRoute.addChildren([
      createRoute({ getParentRoute: () => rootRoute, path: "/" }),
    ]),
    history: createMemoryHistory({ initialEntries: ["/"] }),
  })
  render(<RouterProvider router={router} />)
  return userEvent.setup()
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe("TrashSection", () => {
  it("lists archived things newest first and restores one", async () => {
    let items = [
      {
        kind: "supplier",
        id: "s1",
        name: "Sample Supplies",
        archived_at: "2026-12-01T08:00:00Z",
        archived_by_name: "Sara",
      },
      {
        kind: "customer",
        id: "c1",
        name: "Sample Customer",
        archived_at: "2026-12-10T08:00:00Z",
        archived_by_name: null,
        version: null as number | null,
      },
      {
        kind: "agent",
        id: "a1",
        name: "Old helper",
        archived_at: "2026-11-20T08:00:00Z",
        archived_by_name: null,
        version: 4,
      },
    ]
    const calls = stub((url, method) => {
      if (url.endsWith("/api/trash")) return json({ items })
      if (url.endsWith("/api/parties/c1/restore") && method === "POST") {
        items = items.filter((item) => item.id !== "c1")
        return json({ id: "c1" })
      }
      if (url.endsWith("/api/agents/a1/restore") && method === "POST") {
        items = items.filter((item) => item.id !== "a1")
        return json({ id: "a1" })
      }
      return json({}, 404)
    })
    const user = renderPage(<TrashSection />)
    const list = await screen.findByRole("list")
    const rows = within(list).getAllByRole("listitem")
    expect(rows[0]).toHaveTextContent("Customer: Sample Customer")
    expect(rows[1]).toHaveTextContent("Supplier: Sample Supplies")
    // Restore only: nothing deletes for good from here.
    expect(screen.queryByText(/empty trash/i)).toBeNull()
    expect(screen.queryByText(/for good/i)).toBeNull()

    await user.click(
      screen.getByRole("button", { name: "Restore Sample Customer" })
    )
    await waitFor(() =>
      expect(screen.queryByText(/Sample Customer/)).toBeNull()
    )
    expect(
      calls.some((call) => call.url.endsWith("/api/parties/c1/restore"))
    ).toBe(true)

    // An agent comes back with the version the trash listed, and nothing else.
    await user.click(screen.getByRole("button", { name: "Restore Old helper" }))
    await waitFor(() =>
      expect(
        calls.find((call) => call.url.endsWith("/api/agents/a1/restore"))
      ).toBeDefined()
    )
    expect(
      calls.find((call) => call.url.endsWith("/api/agents/a1/restore"))!.body
    ).toEqual({ expected_version: 4 })
  })

  it("says the page is not available yet when the server lacks it", async () => {
    stub(() => json({ error: { code: "not_found" } }, 404))
    renderPage(<TrashSection />)
    expect(await screen.findByText("Not available yet")).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: /retry/i })).toBeNull()
  })
})

describe("RolesSection", () => {
  it("saves a tick with the version read and keeps the owner fixed", async () => {
    const matrix = {
      jobs: [
        {
          job: "owner",
          label: "Owner",
          base_role: "owner",
          member_count: 1,
          custom: false,
        },
        {
          job: "cashier",
          label: "Cashier",
          base_role: "cashier",
          member_count: 2,
          custom: false,
        },
      ],
      // Price changes are per-person only: never a job column, even if sent.
      capabilities: ["party_write", "price_override"],
      grants: {
        owner: { party_write: true },
        cashier: { party_write: false },
      },
      version: 7,
    }
    const calls = stub((url, method, body) => {
      if (url.endsWith("/api/business/job-permissions")) {
        if (method === "PUT")
          return json({
            ...matrix,
            grants: (body as { grants: unknown }).grants,
            version: 8,
          })
        return json(matrix)
      }
      return json({}, 404)
    })
    const user = renderPage(<RolesSection />)
    const ownerBox = await screen.findByRole("checkbox", {
      name: /^Owner: /,
    })
    expect(ownerBox).toBeChecked()
    expect(ownerBox).toHaveAttribute("aria-disabled", "true")

    expect(
      screen.getAllByRole("checkbox", { name: /^Cashier: / })
    ).toHaveLength(1)
    await user.click(screen.getByRole("checkbox", { name: /^Cashier: / }))
    // A tick is a draft: nothing is sent until the owner's password is given.
    expect(calls.find((call) => call.method === "PUT")).toBeUndefined()
    const save = screen.getByRole("button", { name: "Save 1 change" })
    expect(save).toBeDisabled()
    await user.type(
      screen.getByLabelText("Your current password"),
      "owner-password"
    )
    await user.click(save)
    await waitFor(() =>
      expect(calls.find((call) => call.method === "PUT")).toBeDefined()
    )
    // Exactly what JobPermissionsWrite accepts: no idempotency key.
    expect(calls.find((call) => call.method === "PUT")!.body).toEqual({
      grants: {
        owner: { party_write: true },
        cashier: { party_write: true },
      },
      expected_version: 7,
      current_password: "owner-password",
    })
    await waitFor(() =>
      expect(screen.queryByRole("button", { name: "Save 1 change" })).toBeNull()
    )
    expect(screen.getByRole("checkbox", { name: /^Cashier: / })).toBeChecked()
  })

  it("keeps the draft and says so when the password is wrong", async () => {
    const matrix = {
      jobs: [
        {
          job: "cashier",
          label: "Cashier",
          base_role: "cashier",
          member_count: 2,
          custom: false,
        },
      ],
      capabilities: ["party_write"],
      grants: { cashier: { party_write: false } },
      version: 7,
    }
    stub((url, method) => {
      if (url.endsWith("/api/business/job-permissions"))
        return method === "PUT"
          ? json({ error: { code: "unauthenticated", message: "No" } }, 401)
          : json(matrix)
      return json({}, 404)
    })
    const user = renderPage(<RolesSection />)
    await user.click(
      await screen.findByRole("checkbox", { name: /^Cashier: / })
    )
    await user.type(screen.getByLabelText("Your current password"), "wrong")
    await user.click(screen.getByRole("button", { name: "Save 1 change" }))
    expect(
      await screen.findByText(
        "Your current password is not right. Check it and try again."
      )
    ).toBeInTheDocument()
    expect(screen.getByRole("checkbox", { name: /^Cashier: / })).toBeChecked()
    expect(screen.getByLabelText("Your current password")).toHaveValue("")
  })
})

describe("NotificationChannels", () => {
  const prefs = {
    events: Object.fromEntries(
      [
        "online_order",
        "quote_decided",
        "invoice_overdue",
        "item_low",
        "purchase_received",
        "new_device_sign_in",
      ].map((event) => [event, { in_app: true, email: false }])
    ),
    preset_in_app: "custom",
    preset_email: "focused",
    daily_summary: { enabled: false, time: "08:00" },
    quiet_hours: { enabled: false, from: "22:00", to: "07:00" },
    version: 2,
  }

  it("offers the app and email only, with the grid for Custom", async () => {
    stub((url) =>
      url.endsWith("/api/notification-preferences")
        ? json(prefs)
        : json({}, 404)
    )
    renderPage(<NotificationChannels fallback={<p>Email switches</p>} />)
    expect(await screen.findAllByText("In the app")).not.toHaveLength(0)
    expect(screen.getByText("Custom: pick each update")).toBeInTheDocument()
    expect(screen.queryByText(/phone/i)).toBeNull()
    // Email follows its preset, so its column waits for Custom.
    expect(
      screen.getByRole("checkbox", { name: "A new online order by Email" })
    ).toHaveAttribute("aria-disabled", "true")
  })

  it("saves exactly what PreferencesWrite accepts", async () => {
    const calls = stub((url, method, body) =>
      url.endsWith("/api/notification-preferences")
        ? json(method === "PUT" ? { ...prefs, ...(body as object) } : prefs)
        : json({}, 404)
    )
    const user = renderPage(
      <NotificationChannels fallback={<p>Email switches</p>} />
    )
    const cell = await screen.findByRole("checkbox", {
      name: /^A new online order by (?!Email)/,
    })
    await user.click(cell)
    await waitFor(() =>
      expect(calls.find((call) => call.method === "PUT")).toBeDefined()
    )
    const { version, ...rest } = prefs
    expect(calls.find((call) => call.method === "PUT")!.body).toEqual({
      ...rest,
      events: {
        ...rest.events,
        online_order: { in_app: false, email: false },
      },
      expected_version: version,
    })
  })

  it("keeps the email switches on a server without channels", async () => {
    stub(() => json({}, 404))
    renderPage(<NotificationChannels fallback={<p>Email switches</p>} />)
    expect(await screen.findByText("Email switches")).toBeInTheDocument()
  })
})

describe("ActivityLogSection", () => {
  it("groups events by day and filters by category", async () => {
    const calls = stub((url) =>
      url.includes("/api/activity-log")
        ? json({
            events: [
              {
                id: "e1",
                at: "2026-12-09T09:00:00Z",
                actor_name: "Sara",
                category: "sales",
                action: "sale.completed",
                summary: "Completed sale S-101",
                entity_kind: "sale",
                entity_id: "x",
              },
            ],
            day_counts: [],
            people: [{ id: "p1", name: "Sara" }],
            next_cursor: null,
          })
        : json({}, 404)
    )
    const user = renderPage(<ActivityLogSection />)
    expect(await screen.findByText("Completed sale S-101")).toBeInTheDocument()
    expect(screen.getByText("Sara · Sales")).toBeInTheDocument()

    await user.click(screen.getByRole("tab", { name: "Money" }))
    await waitFor(() =>
      expect(calls.some((call) => call.url.includes("category=money"))).toBe(
        true
      )
    )
  })
})

describe("Activity log download", () => {
  it("keeps names and words from running as formulas in a spreadsheet", async () => {
    stub((url) =>
      url.includes("/api/activity-log")
        ? json({
            events: [
              {
                id: "e1",
                at: "2026-12-09T09:00:00Z",
                actor_name: '=HYPERLINK("https://example.com")',
                category: "sales",
                action: "sale.completed",
                summary: "@SUM(A1), +1\rnext",
                entity_kind: "sale",
                entity_id: "x",
              },
            ],
            day_counts: [],
            people: [],
            next_cursor: null,
          })
        : json({}, 404)
    )
    const download = vi
      .spyOn(csvDownload, "downloadCsv")
      .mockImplementation(() => {})
    const user = renderPage(<ActivityLogSection />)
    await screen.findByText(/@SUM/)
    await user.click(screen.getByRole("button", { name: "Export shown" }))
    const [header, row] = download.mock.calls[0]![1].split("\r\n")
    expect(header).toBe('"Date","Time","Person","Category","What happened"')
    expect(row).toContain(`"'=HYPERLINK(""https://example.com"")"`)
    expect(row).toContain(`"'@SUM(A1), +1\rnext"`)
    download.mockRestore()
  })
})

describe("DataSection", () => {
  it("picks what to import, opens that import and lists past imports with a translated status", async () => {
    stub((url) => {
      if (url.endsWith("/api/imports/history"))
        return json({
          imports: [
            {
              id: "i1",
              kind: "items",
              at: "2026-12-02T08:00:00Z",
              by_name: "Sample Person",
              rows: 248,
              status: "done",
            },
          ],
        })
      return json({})
    })
    const user = renderPage(<DataSection />)
    expect(
      await screen.findByRole("heading", { name: "Imports & exports" })
    ).toBeVisible()
    expect(screen.getByText("Upload a CSV file")).toBeVisible()
    expect(
      screen.getByRole("button", { name: "Download template" })
    ).toBeVisible()
    expect(screen.getByText("Full backup")).toBeVisible()
    expect(await screen.findByText("Items: 248 rows")).toBeVisible()
    expect(screen.getByText("Done")).toBeVisible()
    await user.click(screen.getByRole("button", { name: "Choose file" }))
    expect(await screen.findByRole("dialog")).toBeVisible()
  })
})
