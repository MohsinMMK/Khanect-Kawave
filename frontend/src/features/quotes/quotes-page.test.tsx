import { act, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, describe, expect, it, vi } from "vite-plus/test"

import type { SalesWorkSummary, SalesWorkTotals } from "@/lib/types"
import { json, plannedSale, renderQuotes, urlOf } from "./quotes-test-support"

vi.mock("@/lib/auth", () => ({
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

/** Stage and Type live in the header's Filters popover. */
async function openFilters(user: ReturnType<typeof userEvent.setup>) {
  if (screen.queryByRole("dialog", { name: "Filters" })) return
  await user.click(screen.getByRole("button", { name: /^Filters/ }))
  await screen.findByRole("dialog", { name: "Filters" })
}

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
  totals: SalesWorkTotals = TOTALS
) {
  const pageRequests: PageRequest[] = []
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL) => {
      const url = urlOf(input)
      if (url.includes("/api/sales-work/summary")) return json(totals)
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

const showButton = (number: string) =>
  screen.getByRole("button", { name: `Show ${number}` })

describe("QuotesPage", () => {
  it("keeps earlier held sales readable and filterable in the list", async () => {
    stubRegister()
    renderQuotes("/quotes?type=held_cart")
    expect(
      await screen.findByRole("button", { name: "Show HC-000001" })
    ).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "Show QT-000001" })).toBeNull()
    expect(
      screen.getByRole("button", { name: "Clear type filter: Held sales" })
    ).toBeInTheDocument()
    expect(screen.getByRole("status")).toHaveTextContent(
      "New ones are in New sale › Held."
    )
  })

  it("shows held sales as board cards in the Draft column", async () => {
    stubRegister()
    renderQuotes("/quotes?type=held_cart&view=board")
    const board = await screen.findByRole("region", { name: "Quote board" })
    const drafts = within(board).getByRole("region", { name: "Draft quotes" })
    expect(
      await within(drafts).findByRole("button", {
        name: "Show HC-000001, Held sale for Walk-in customer",
      })
    ).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: /QT-000001/ })).toBeNull()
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
      await screen.findByRole("button", { name: "Show QT-000051" })
    ).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "Show QT-000001" })).toBeNull()

    const search = screen.getByRole("textbox", { name: "Search quotes" })
    await user.type(search, "QT-000001")
    expect(
      await screen.findByRole("button", { name: "Show QT-000001" })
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
        screen.queryByRole("button", { name: "Show QT-000001" })
      ).toBeNull()
    )
    await user.click(screen.getByRole("button", { name: "Load more quotes" }))
    expect(
      await screen.findByRole("button", { name: "Show QT-000001" })
    ).toBeInTheDocument()
    expect(pageRequests.at(-1)).toMatchObject({ offset: 50, limit: 50 })
    expect(
      screen.queryByRole("button", { name: "Load more quotes" })
    ).toBeNull()
  })

  it("keeps search and direct filters available on mobile", async () => {
    vi.stubGlobal("innerWidth", 390)
    stubRegister([])

    renderQuotes()
    const user = userEvent.setup()
    // Phone header: the search opens from its button; Stage and Type sit in
    // the Filters popover beside the views.
    const searchButton = await screen.findByRole("button", {
      name: "Search quotes",
    })
    expect(screen.queryByRole("textbox", { name: "Search quotes" })).toBeNull()
    expect(
      screen.getByRole("tablist", { name: "Quote views" })
    ).toBeInTheDocument()
    expect(screen.getByRole("link", { name: "New quote" })).toHaveAttribute(
      "href",
      "/quotes/new"
    )
    await openFilters(user)
    expect(screen.getByRole("combobox", { name: "Stage" })).toBeInTheDocument()
    expect(screen.getByRole("combobox", { name: "Type" })).toBeInTheDocument()
    await user.keyboard("{Escape}")
    expect(
      await screen.findByRole("heading", { name: "Create your first quote" })
    ).toBeInTheDocument()
    expect(screen.getByText(/Quotes you save appear here/)).toHaveTextContent(
      "Held sales are in New sale › Held."
    )

    await user.click(searchButton)
    const search = screen.getByRole("textbox", { name: "Search quotes" })
    expect(search).toHaveFocus()
    await user.type(search, "Maya")
    expect(search).toHaveValue("Maya")
    await user.click(screen.getByRole("button", { name: "Clear search" }))
    expect(search).toHaveValue("")
    expect(search).toHaveFocus()
    await user.type(search, "Doha{Enter}")
    // Enter closes the field; the query stays as a chip and on the button.
    expect(
      screen.getByRole("button", {
        name: "Search quotes (searching for Doha)",
      })
    ).toHaveFocus()
    expect(
      screen.getByRole("button", { name: "Clear search: Doha" })
    ).toBeInTheDocument()
  })

  it("holds search, type, stage and view in the URL across list and board", async () => {
    const { pageRequests } = stubRegister()
    const { router } = renderQuotes()
    const user = userEvent.setup()
    const search = await screen.findByRole("textbox", {
      name: "Search quotes",
    })
    expect(
      await screen.findByRole("button", { name: "Show HC-000001" })
    ).toBeInTheDocument()

    await user.type(search, "Maya")
    await waitFor(() =>
      expect(
        screen.queryByRole("button", { name: "Show HC-000001" })
      ).toBeNull()
    )
    expect(showButton("QT-000001")).toBeInTheDocument()
    await user.click(screen.getByRole("tab", { name: "Board" }))
    const board = await screen.findByRole("region", { name: "Quote board" })
    expect(
      await within(board).findByRole("button", { name: /Show QT-000001/ })
    ).toBeInTheDocument()
    await waitFor(() =>
      expect(router.state.location.search).toEqual({
        q: "Maya",
        view: "board",
      })
    )
    await user.click(screen.getByRole("tab", { name: "List" }))
    expect(search).toHaveValue("Maya")

    await user.clear(search)
    await openFilters(user)
    const stageFilter = screen.getByRole("combobox", { name: "Stage" })
    expect(stageFilter).toHaveTextContent("All stages")
    await user.click(stageFilter)
    await user.click(await screen.findByRole("option", { name: "Invoiced" }))
    expect(stageFilter).toHaveTextContent("Invoiced")
    expect(
      await screen.findByRole("button", { name: "Show SO-000001" })
    ).toBeInTheDocument()
    await waitFor(() =>
      expect(
        screen.queryByRole("button", { name: "Show QT-000001" })
      ).toBeNull()
    )
    await waitFor(() =>
      expect(router.state.location.search).toEqual({ stage: "closed" })
    )
    // Invoiced asks the server for fulfilled records only.
    expect(pageRequests.at(-1)?.stage).toBe("fulfilled")

    await openFilters(user)
    await user.click(screen.getByRole("combobox", { name: "Type" }))
    await user.click(
      await screen.findByRole("option", { name: "Sales orders" })
    )
    await waitFor(() =>
      expect(router.state.location.search).toEqual({
        stage: "closed",
        type: "sales_order",
      })
    )
    expect(
      screen.getByRole("button", { name: "Filters (2 applied)" })
    ).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "Clear stage filter: Invoiced" })
    ).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "Clear type filter: Sales orders" })
    ).toBeInTheDocument()
  })

  it("restores filters from a shared URL and clears them together", async () => {
    stubRegister()
    const { router } = renderQuotes(
      "/quotes?q=nothing-matches&type=held_cart&stage=draft&view=cards"
    )
    const user = userEvent.setup()
    expect(
      await screen.findByRole("textbox", { name: "Search quotes" })
    ).toHaveValue("nothing-matches")
    expect(
      screen.getByRole("button", { name: "Clear type filter: Held sales" })
    ).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "Clear stage filter: Draft" })
    ).toBeInTheDocument()
    expect(
      await screen.findByText(/Try another number, customer, type or stage/)
    ).toHaveTextContent("Held sales are in New sale › Held.")
    expect(screen.getByRole("tab", { name: "Cards" })).toHaveAttribute(
      "aria-selected",
      "true"
    )
    await user.click(
      await screen.findByRole("button", { name: "Clear filters" })
    )
    await waitFor(() =>
      expect(router.state.location.search).toEqual({ view: "cards" })
    )
    await act(async () => {
      await router.navigate({ to: "/quotes", search: {} })
    })
    await waitFor(() =>
      expect(
        screen.getByRole("textbox", { name: "Search quotes" })
      ).toHaveValue("")
    )
  })

  it("clears the stage on Overview instead of hiding it there", async () => {
    stubRegister()
    const { router } = renderQuotes("/quotes?stage=draft&type=quotation")
    const user = userEvent.setup()
    expect(
      await screen.findByRole("button", { name: "Clear stage filter: Draft" })
    ).toBeInTheDocument()

    await user.click(screen.getByRole("tab", { name: "Overview" }))
    await waitFor(() =>
      expect(router.state.location.search).toEqual({
        view: "overview",
        type: "quotation",
      })
    )
    expect(
      screen.queryByRole("button", { name: /^Clear stage filter/ })
    ).toBeNull()

    // Back on the List, no stage returns unseen.
    await user.click(screen.getByRole("tab", { name: "List" }))
    await waitFor(() =>
      expect(router.state.location.search).toEqual({ type: "quotation" })
    )
    expect(
      screen.queryByRole("button", { name: /^Clear stage filter/ })
    ).toBeNull()
  })

  it("labels declined and expired quotations in the list and the board", async () => {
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
    stubRegister([declined, lapsed, invoiced])
    renderQuotes("/quotes")
    const row = async (number: string) =>
      within(
        (await screen.findByRole("button", { name: `Show ${number}` })).closest(
          "tr"
        ) as HTMLElement
      )
    expect((await row("QT-000001")).getByText("Declined")).toBeInTheDocument()
    expect((await row("QT-000001")).queryByText("Sent")).toBeNull()
    expect((await row("QT-000002")).getByText("Expired")).toBeInTheDocument()
    expect((await row("SO-000001")).getByText("Invoiced")).toBeInTheDocument()

    await userEvent.setup().click(screen.getByRole("tab", { name: "Board" }))
    const sentColumn = await screen.findByRole("region", {
      name: "Sent quotes",
    })
    expect(await within(sentColumn).findByText("Declined")).toBeInTheDocument()
    expect(within(sentColumn).getByText("Expired")).toBeInTheDocument()
  })

  it("sorts by a clicked column heading and flips it on the next click", async () => {
    const { pageRequests } = stubRegister()
    const user = userEvent.setup()
    const { router } = renderQuotes()
    await screen.findByRole("button", { name: "Show QT-000001" })
    const table = () => screen.getByRole("table", { name: "Quotes" })
    const heading = (name: string) =>
      within(table()).getByRole("columnheader", { name: new RegExp(name) })
    expect(heading("Last change")).toHaveAttribute("aria-sort", "descending")

    await user.click(
      within(table()).getByRole("button", { name: "Sort by Customer" })
    )
    await waitFor(() =>
      expect(router.state.location.search).toEqual({ sort: "customer_asc" })
    )
    await waitFor(() => expect(pageRequests.at(-1)?.sort).toBe("customer_asc"))
    expect(heading("Customer")).toHaveAttribute("aria-sort", "ascending")

    await user.click(
      within(table()).getByRole("button", { name: "Sort by Customer" })
    )
    await waitFor(() =>
      expect(router.state.location.search).toEqual({ sort: "customer_desc" })
    )

    // Back to the default order clears the URL.
    await user.click(
      within(table()).getByRole("button", { name: "Sort by Last change" })
    )
    await waitFor(() => expect(router.state.location.search).toEqual({}))
    // Status has no server order, so its heading stays a label.
    expect(
      within(table()).queryByRole("button", { name: "Sort by Status" })
    ).toBeNull()
  })

  it("shows a quote in the side panel from its number or its row", async () => {
    stubRegister()
    const user = userEvent.setup()
    const { router } = renderQuotes("/quotes?q=QT")
    await user.click(
      await screen.findByRole("button", { name: "Show QT-000001" })
    )
    await waitFor(() =>
      expect(router.state.location.search).toEqual({
        q: "QT",
        quote: "quote-1",
      })
    )
    const panel = await screen.findByRole("dialog", { name: "QT-000001" })
    expect(panel).toHaveAccessibleDescription("Maya Stores")
    expect(
      within(panel).getByRole("link", { name: "Open QT-000001 full page" })
    ).toHaveAttribute("href", "/quotes/quote-1")
    expect(
      within(panel).getByRole("link", { name: "Open quote" })
    ).toHaveAttribute("href", "/quotes/quote-1")
    expect(await within(panel).findByText("USB-C Cable")).toBeInTheDocument()
    await user.keyboard("{Escape}")
    await waitFor(() =>
      expect(router.state.location.search).toEqual({ q: "QT" })
    )
  })

  it("shows server totals on Overview; a card opens the List filtered to it", async () => {
    const { pageRequests } = stubRegister()
    const user = userEvent.setup()
    const { router } = renderQuotes("/quotes?view=overview")
    const totals = await screen.findByRole("region", { name: "Quote totals" })
    await waitFor(() =>
      expect(
        within(totals).getByRole("button", { name: "Sent quotes" })
      ).toHaveAccessibleDescription(/QAR 24\.00, 1 record/)
    )
    expect(
      screen.getByRole("region", { name: "Follow-ups" })
    ).toBeInTheDocument()
    await waitFor(() =>
      expect(pageRequests).toContainEqual(
        expect.objectContaining({ stage: "waiting", sort: "expires_asc" })
      )
    )
    // Overview shows everything, so it has no Display menu.
    expect(
      screen.queryByRole("button", { name: /^Display options/ })
    ).toBeNull()

    await user.click(
      within(totals).getByRole("button", { name: "Sent quotes" })
    )
    await waitFor(() =>
      expect(router.state.location.search).toEqual({ stage: "issued" })
    )
    expect(
      await screen.findByRole("button", { name: "Show QT-000001" })
    ).toBeInTheDocument()
  })

  it("opens Expiring this week on the stage its count uses, without declined quotes", async () => {
    const soon = summary({
      id: "quote-soon",
      work_number: "QT-000002",
      expires_at: new Date(Date.now() + 2 * 86_400_000).toISOString(),
    })
    const declined = summary({
      id: "quote-declined",
      work_number: "QT-000003",
      quote_state: "declined",
    })
    const { pageRequests } = stubRegister([held, sent, soon, declined], {
      ...TOTALS,
      issued: { count: 3, total: "72.00" },
      declined: { count: 1, total: "24.00" },
      expiring_soon: { count: 1, total: "24.00" },
    })
    const user = userEvent.setup()
    const { router } = renderQuotes("/quotes?view=overview")
    const waiting = await screen.findByRole("region", {
      name: "Waiting on the customer",
    })
    expect(
      await within(waiting).findByRole("button", { name: /QT-000002/ })
    ).toBeInTheDocument()
    expect(
      within(waiting).queryByRole("button", { name: /QT-000003/ })
    ).toBeNull()

    const followUps = screen.getByRole("region", { name: "Follow-ups" })
    await user.click(
      within(followUps).getByRole("button", { name: /Expiring this week/ })
    )
    await waitFor(() =>
      expect(router.state.location.search).toEqual({ stage: "expiring" })
    )
    await waitFor(() =>
      expect(pageRequests).toContainEqual(
        expect.objectContaining({ stage: "expiring" })
      )
    )
    expect(
      await screen.findByRole("button", { name: "Show QT-000002" })
    ).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "Show QT-000001" })).toBeNull()
  })
})
