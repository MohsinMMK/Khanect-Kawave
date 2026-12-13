import { cleanup, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, describe, expect, it, vi } from "vite-plus/test"

import { makeView } from "@/components/database/database-model"
import type { SalesWorkSummary, SalesWorkTotals } from "@/lib/types"
import { DEFAULT_QUOTE_VIEWS, QUOTE_VIEWS_STORAGE_KEY } from "./quote-database"
import { json, plannedSale, renderQuotes, urlOf } from "./quotes-test-support"
import { openToolbarSearch } from "@/test/toolbar-search"
import { emptyCustomPropertiesResponse } from "@/test/custom-property-fixtures"

vi.mock("@/lib/auth", () => ({
  useOptionalAuthUser: () => null,
  useAuth: () => ({
    user: { id: "owner-1", username: "owner", role: "owner" },
    isLoading: false,
    isError: false,
  }),
}))

vi.mock("@/components/ui/sidebar", () => ({
  SidebarTrigger: ({ className }: { className?: string }) => (
    <button type="button" className={className} aria-label="Toggle Sidebar" />
  ),
}))

afterEach(() => {
  vi.unstubAllGlobals()
  window.localStorage.clear()
})

function summary(
  overrides: Partial<SalesWorkSummary> & Pick<SalesWorkSummary, "id">
): SalesWorkSummary {
  return {
    work_number: overrides.id.toUpperCase(),
    kind: "quotation",
    status: "issued",
    version: 1,
    party_id: "customer-1",
    party_name: "Maya Stores",
    total: "24.00",
    line_count: 2,
    created_at: "2026-09-20T10:00:00Z",
    updated_at: "2026-09-21T10:00:00Z",
    expires_at: "2099-10-20T21:00:00Z",
    quote_state: "pending",
    ...overrides,
  }
}

const held = summary({
  id: "held-1",
  work_number: "HC-000001",
  kind: "held_cart",
  status: "draft",
  party_id: null,
  party_name: null,
  total: "10.00",
  line_count: 1,
  updated_at: "2026-09-22T10:00:00Z",
  expires_at: null,
  quote_state: undefined,
})
const sent = summary({ id: "quote-1", work_number: "QT-000001" })
const invoiced = summary({
  id: "order-1",
  work_number: "SO-000001",
  kind: "sales_order",
  status: "fulfilled",
  party_id: "customer-2",
  party_name: "Doha Shop",
  total: "50.00",
  line_count: 1,
  updated_at: "2026-09-20T10:00:00Z",
  expires_at: null,
  quote_state: undefined,
})

type PageRequest = {
  search: string
  kind: string | null
  stage: string | null
  sort: string | null
  offset: number
  limit: number
}

const WEEK_MS = 7 * 86_400_000

/** Server stage rules: `issued` is every sent quote, declined or not. */
function matchesStage(row: SalesWorkSummary, stage: string | null) {
  const pending = row.status === "issued" && row.quote_state === "pending"
  const expires = row.expires_at === null ? null : Date.parse(row.expires_at)
  switch (stage) {
    case null:
      return true
    case "declined":
      return row.status === "issued" && row.quote_state === "declined"
    case "expired":
      return pending && expires !== null && expires <= Date.now()
    case "expiring":
      return (
        pending &&
        expires !== null &&
        expires > Date.now() &&
        expires <= Date.now() + WEEK_MS
      )
    case "waiting":
      return pending && (expires === null || expires > Date.now())
    default:
      return row.status === stage
  }
}

function sortRows(rows: SalesWorkSummary[], sort: string | null) {
  const [key, direction] = (sort ?? "date_desc").split("_")
  const value = (row: SalesWorkSummary) => {
    switch (key) {
      case "number":
        return row.work_number
      case "customer":
        return row.party_name ?? "Walk-in customer"
      case "total":
        return row.total.padStart(12, "0")
      case "expires":
        return row.expires_at ?? "~"
      default:
        return row.updated_at
    }
  }
  const sorted = [...rows].sort((left, right) =>
    value(left).localeCompare(value(right))
  )
  return direction === "desc" ? sorted.reverse() : sorted
}

const ZERO = { count: 0, total: "0.00" }
const TOTALS: SalesWorkTotals = {
  draft: { count: 1, total: "10.00" },
  issued: { count: 1, total: "24.00" },
  accepted: ZERO,
  partially_fulfilled: ZERO,
  fulfilled: { count: 1, total: "50.00" },
  cancelled: ZERO,
  declined: ZERO,
  expiring_soon: ZERO,
  expired: ZERO,
}

/** A fake register API that honours search, type, stage, sort and offset. */
function stubRegister(
  rows: SalesWorkSummary[] = [held, sent, invoiced],
  totals: SalesWorkTotals = TOTALS,
  summary?: { kpis: unknown; counts: unknown }
) {
  const pageRequests: PageRequest[] = []
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL) => {
      const url = urlOf(input)
      const properties = emptyCustomPropertiesResponse(url)
      if (properties) return properties
      if (url.includes("/api/sales-work/summary")) return json(totals)
      if (url.includes("/api/sales-work/quote-kpis"))
        return summary
          ? json(summary.kpis)
          : json({ error: { code: "not_found", message: "Not found" } }, 404)
      if (url.includes("/api/sales-work/stage-counts"))
        return summary
          ? json(summary.counts)
          : json({ error: { code: "not_found", message: "Not found" } }, 404)
      if (url.includes("/api/sales-work/page")) {
        const params = new URL(url, "http://local").searchParams
        const request: PageRequest = {
          search: (params.get("search") ?? "").toLowerCase(),
          kind: params.get("kind"),
          stage: params.get("stage"),
          sort: params.get("sort"),
          offset: Number(params.get("offset") ?? 0),
          limit: Number(params.get("limit") ?? 50),
        }
        pageRequests.push(request)
        const matching = sortRows(
          rows.filter(
            (row) =>
              `${row.work_number} ${row.party_name ?? "Walk-in customer"}`
                .toLowerCase()
                .includes(request.search) &&
              (!request.kind || row.kind === request.kind) &&
              matchesStage(row, request.stage)
          ),
          request.sort
        )
        return json({
          items: matching.slice(request.offset, request.offset + request.limit),
          next_cursor: null,
          has_more: matching.length > request.offset + request.limit,
        })
      }
      const item = url.match(/\/api\/sales-work\/([\w-]+)$/)
      if (item) {
        const row = rows.find((candidate) => candidate.id === item[1])
        if (row)
          return json({
            ...plannedSale(),
            ...row,
            memo: "",
          })
      }
      return json([])
    })
  )
  return { pageRequests }
}

/** A row's open button ("Open QT-000001, Maya Stores"). */
function openButton(label: string) {
  return screen.getByRole("button", { name: `Open ${label}` })
}

/** The table row a record's open button sits in. */
function rowFor(label: string) {
  const row = openButton(label).closest('[role="row"]')
  if (!(row instanceof HTMLElement)) throw new Error(`No row for ${label}`)
  return within(row)
}

/** The quote rows the register shows, by their open buttons. */
function shownQuoteRows() {
  return screen
    .queryAllByRole("button", { name: /^Open (QT|SO|HC)-/ })
    .map((button) => button.getAttribute("aria-label"))
}

/** Saves the quote views with filters on the default view, as a user would. */
function saveAllQuotesFilters(filters: Record<string, string[]>) {
  window.localStorage.setItem(
    QUOTE_VIEWS_STORAGE_KEY,
    JSON.stringify(
      DEFAULT_QUOTE_VIEWS.map((view) =>
        view.id === "all" ? makeView({ ...view, filters }) : view
      )
    )
  )
}

describe("QuotesPage", () => {
  it("shows quotes in the All quotes table with type and status cells", async () => {
    const declined = summary({
      id: "quote-1",
      work_number: "QT-000001",
      quote_state: "declined",
    })
    const lapsed = summary({
      id: "quote-2",
      work_number: "QT-000002",
      expires_at: "2026-01-01T21:00:00Z",
    })
    stubRegister([held, declined, lapsed, invoiced])
    renderQuotes("/quotes")
    const table = await screen.findByRole("treegrid", { name: "All quotes" })
    // The status tabs stand where the view tabs were; All is open.
    expect(
      within(screen.getByRole("tablist", { name: "Quote status" })).getByRole(
        "tab",
        { name: "All" }
      )
    ).toHaveAttribute("aria-selected", "true")
    expect(
      within(table)
        .getAllByRole("columnheader")
        .map((header) => header.textContent?.trim())
    ).toEqual(
      expect.arrayContaining(["Quote", "Customer", "Type", "Status", "Total"])
    )
    expect(
      await screen.findByRole("button", { name: "Open QT-000001, Maya Stores" })
    ).toBeInTheDocument()
    expect(
      rowFor("QT-000001, Maya Stores").getByText("Declined")
    ).toBeInTheDocument()
    expect(rowFor("QT-000001, Maya Stores").queryByText("Sent")).toBeNull()
    expect(
      rowFor("QT-000002, Maya Stores").getByText("Expired")
    ).toBeInTheDocument()
    expect(
      rowFor("SO-000001, Doha Shop").getByText("Invoiced")
    ).toBeInTheDocument()
    expect(
      rowFor("HC-000001, Walk-in customer").getByText("Held sale")
    ).toBeInTheDocument()
  })

  it("leaves the figures, counts and totals out on a server without them", async () => {
    stubRegister([held, sent, invoiced], TOTALS)
    const { container } = renderQuotes("/quotes")
    await screen.findByRole("button", { name: "Open QT-000001, Maya Stores" })
    const tabs = screen.getByRole("tablist", { name: "Quote status" })
    expect(
      within(tabs)
        .getAllByRole("tab")
        .map((tab) => tab.textContent)
    ).toEqual([
      "All ",
      "Drafts ",
      "Sent ",
      "Approved ",
      "Declined ",
      "Expired ",
    ])
    await waitFor(() =>
      expect(screen.queryByRole("region", { name: "Quote figures" })).toBeNull()
    )
    // The stage summary still totals every quote of the All tab, and leaves
    // out "· N shown" when every quote is on the page.
    await waitFor(() => {
      const line = container.querySelector("[data-slot=database-totals]")
      expect(line).toHaveTextContent("3 quotes")
      expect(line).not.toHaveTextContent("shown")
    })
  })

  it("shows the server's figures, tab counts, quote facts and totals, and narrows by tab", async () => {
    const soon = summary({
      id: "quote-2",
      work_number: "QT-000002",
      title: "Shop fit-out",
      revision_number: 2,
      view_count: 3,
      owner_name: "Sara",
      sent_at: "2026-12-01T08:00:00Z",
      quote_state: "pending",
      status: "issued",
      expired: false,
      expires_at: new Date(Date.now() + 5 * 86_400_000).toISOString(),
    })
    const { pageRequests } = stubRegister([held, soon, invoiced], TOTALS, {
      kpis: {
        open: { count: 4, total: "8400.00" },
        approved: {
          count: 6,
          total: "21000.00",
          series: [{ period_end: "2026-12-01", amount: "500.00", count: 1 }],
        },
        approval_rate: "62.0",
        approval_rate_prev: "50.0",
        median_hours_to_approve: "60.0",
        period_from: "2026-09-13",
        period_to: "2026-12-12",
      },
      counts: {
        all: 12,
        drafts: 2,
        sent: 4,
        approved: 3,
        declined: 1,
        expired: 2,
      },
    })
    const user = userEvent.setup()
    const { router } = renderQuotes("/quotes")
    await screen.findByRole("button", { name: "Open QT-000002, Maya Stores" })

    const figures = await screen.findByRole("region", { name: "Quote figures" })
    expect(figures).toHaveTextContent("Open quotesQAR 8,400.004 quotes")
    expect(figures).toHaveTextContent("Approval rate62%Up from 50%")
    expect(figures).toHaveTextContent("Time to approve2.5 days")

    const row = rowFor("QT-000002, Maya Stores")
    expect(row.getByText("v2")).toBeInTheDocument()
    expect(row.getByText("Shop fit-out")).toBeInTheDocument()
    expect(row.getByText("Viewed ×3")).toBeInTheDocument()
    expect(row.getByText(/^[4-6] days left$/)).toHaveClass(
      "text-warning-foreground"
    )

    const tabs = screen.getByRole("tablist", { name: "Quote status" })
    await user.click(await within(tabs).findByRole("tab", { name: "Sent 4" }))
    await waitFor(() =>
      expect(router.state.location.search).toEqual({ status: "sent" })
    )
    await waitFor(() => expect(pageRequests.at(-1)?.stage).toBe("waiting"))
    await user.click(within(tabs).getByRole("tab", { name: "Approved 3" }))
    await waitFor(() => expect(pageRequests.at(-1)?.stage).toBe("accepted"))
  })

  it("asks the server for a saved view's type and stage filters", async () => {
    saveAllQuotesFilters({ type: ["held_cart"] })
    const heldOnly = stubRegister()
    renderQuotes("/quotes")
    expect(
      await screen.findByRole("button", {
        name: "Open HC-000001, Walk-in customer",
      })
    ).toBeInTheDocument()
    expect(shownQuoteRows()).toEqual(["Open HC-000001, Walk-in customer"])
    expect(heldOnly.pageRequests.at(-1)).toMatchObject({ kind: "held_cart" })
    cleanup()
    window.localStorage.clear()

    // Invoiced asks the server for fulfilled records only.
    saveAllQuotesFilters({ stage: ["closed"] })
    const closed = stubRegister()
    renderQuotes("/quotes")
    expect(
      await screen.findByRole("button", { name: "Open SO-000001, Doha Shop" })
    ).toBeInTheDocument()
    expect(shownQuoteRows()).toEqual(["Open SO-000001, Doha Shop"])
    expect(closed.pageRequests.at(-1)?.stage).toBe("fulfilled")
    cleanup()
    window.localStorage.clear()

    // Nothing matches: the filtered empty state clears the view's filters.
    saveAllQuotesFilters({ type: ["held_cart"], stage: ["cancelled"] })
    stubRegister()
    const user = userEvent.setup()
    const { router } = renderQuotes("/quotes?q=nothing")
    expect(
      await screen.findByText(
        "Try another number, customer, type, stage or filter."
      )
    ).toBeInTheDocument()
    // The empty state's Clear filters, not the toolbar's.
    await user.click(
      within(
        screen
          .getByText("Try another number, customer, type, stage or filter.")
          .closest<HTMLElement>('[data-slot="empty"]')!
      ).getByRole("button", { name: "Clear filters" })
    )
    await waitFor(() => expect(router.state.location.search).toEqual({}))
    expect(
      await screen.findByRole("button", { name: "Open QT-000001, Maya Stores" })
    ).toBeInTheDocument()
    expect(
      window.localStorage.getItem(QUOTE_VIEWS_STORAGE_KEY) ?? ""
    ).not.toContain("held_cart")
  })

  it("finds an older quote by server search, keeps it in the URL and loads the next page", async () => {
    const rows = Array.from({ length: 51 }, (_, index) =>
      summary({
        id: `quote-${index}`,
        work_number: `QT-${String(index + 1).padStart(6, "0")}`,
        updated_at: new Date(Date.UTC(2026, 8, 1, 0, index)).toISOString(),
      })
    )
    const { pageRequests } = stubRegister(rows)
    const { router } = renderQuotes()
    const user = userEvent.setup()
    expect(
      await screen.findByRole("button", { name: "Open QT-000051, Maya Stores" })
    ).toBeInTheDocument()
    expect(
      screen.queryByRole("button", { name: "Open QT-000001, Maya Stores" })
    ).toBeNull()

    const search = await openToolbarSearch(user, "Search quotes")
    await user.type(search, "QT-000001")
    expect(
      await screen.findByRole("button", { name: "Open QT-000001, Maya Stores" })
    ).toBeInTheDocument()
    expect(pageRequests.some((request) => request.search === "qt-000001")).toBe(
      true
    )
    await waitFor(() =>
      expect(router.state.location.search).toEqual({ q: "QT-000001" })
    )

    await user.clear(search)
    await waitFor(() => expect(router.state.location.search).toEqual({}))
    await waitFor(() =>
      expect(
        screen.queryByRole("button", { name: "Open QT-000001, Maya Stores" })
      ).toBeNull()
    )
    // The register loads 50 at a time; Load more asks for the older ones.
    await user.click(screen.getByRole("button", { name: "Load more" }))
    expect(
      await screen.findByRole("button", { name: "Open QT-000001, Maya Stores" })
    ).toBeInTheDocument()
    expect(pageRequests.at(-1)).toMatchObject({ offset: 50, limit: 50 })
  })

  it("lays quotes on the Status board; a card cannot move between lanes", async () => {
    const declined = summary({
      id: "quote-1",
      work_number: "QT-000001",
      quote_state: "declined",
    })
    const lapsed = summary({
      id: "quote-2",
      work_number: "QT-000002",
      expires_at: "2026-01-01T21:00:00Z",
    })
    const { pageRequests } = stubRegister([held, declined, lapsed, invoiced])
    const user = userEvent.setup()
    renderQuotes("/quotes")
    // With the status tabs on, the saved views are in View settings.
    await user.click(
      await screen.findByRole("button", { name: /^View settings/ })
    )
    // The first Board is the saved view; the Layout group has one too.
    await user.click(
      (await screen.findAllByRole("menuitemradio", { name: "Board" }))[0]
    )
    const board = await screen.findByRole("group", { name: "Quotes by status" })
    const drafts = within(board).getByRole("region", { name: "Status: Draft" })
    const sentLane = within(board).getByRole("region", {
      name: "Status: Sent",
    })
    const invoicedLane = within(board).getByRole("region", {
      name: "Status: Invoiced",
    })
    expect(
      await within(drafts).findByRole("button", { name: "Open HC-000001" })
    ).toBeInTheDocument()
    expect(
      await within(sentLane).findByRole("button", { name: "Open QT-000001" })
    ).toBeInTheDocument()
    expect(
      within(sentLane).getByRole("button", { name: "Open QT-000002" })
    ).toBeInTheDocument()
    expect(
      await within(invoicedLane).findByRole("button", {
        name: "Open SO-000001",
      })
    ).toBeInTheDocument()
    // Each lane asks the server for its own stage.
    expect(pageRequests.map((request) => request.stage)).toEqual(
      expect.arrayContaining(["draft", "issued", "fulfilled"])
    )
    // Status changes only through the record's actions.
    expect(
      within(board).queryByRole("button", { name: /^Move to another/ })
    ).toBeNull()
  })

  it("peeks a quote from its row and closes back to the register", async () => {
    stubRegister()
    const user = userEvent.setup()
    const { router } = renderQuotes("/quotes?q=QT")
    await user.click(
      await screen.findByRole("button", { name: "Open QT-000001, Maya Stores" })
    )
    await waitFor(() =>
      expect(router.state.location.search).toEqual({
        q: "QT",
        quote: "quote-1",
      })
    )
    const peek = await screen.findByRole("complementary", {
      name: "QT-000001, quote page",
    })
    // The peeked row has no open button of its own.
    expect(
      screen.queryByRole("button", { name: "Open QT-000001, Maya Stores" })
    ).toBeNull()
    expect(
      within(peek).getByRole("navigation", { name: "Quote actions" })
    ).toBeInTheDocument()
    expect(
      within(peek).getByRole("list", { name: "Quote properties" })
    ).toBeInTheDocument()
    await user.click(within(peek).getByRole("tab", { name: /Items/ }))
    expect(await within(peek).findByText("USB-C Cable")).toBeInTheDocument()
    // The ⋯ menu holds the full page, the link and the calendar.
    await user.click(
      within(peek).getByRole("button", { name: "More for QT-000001" })
    )
    expect(
      await screen.findByRole("menuitem", { name: "Open quote page" })
    ).toHaveAttribute("href", "/quotes/quote-1")
    expect(
      screen.getByRole("menuitem", { name: "Copy link" })
    ).toBeInTheDocument()
    expect(
      screen.getByRole("menuitem", { name: "Show on calendar" })
    ).toHaveAttribute("href", expect.stringContaining("/calendar"))
    await user.keyboard("{Escape}")
    await waitFor(() =>
      expect(
        screen.queryByRole("menuitem", { name: "Copy link" })
      ).not.toBeInTheDocument()
    )
    await user.click(within(peek).getByRole("button", { name: "Close" }))
    await waitFor(() =>
      expect(router.state.location.search).toEqual({ q: "QT" })
    )
  })

  it("opens a shared quote link in the peek", async () => {
    stubRegister()
    renderQuotes("/quotes?quote=order-1")
    expect(
      await screen.findByRole("complementary", {
        name: "SO-000001, sales order page",
      })
    ).toBeInTheDocument()
  })
})
