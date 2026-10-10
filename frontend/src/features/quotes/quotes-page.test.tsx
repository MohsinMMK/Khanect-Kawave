import { act, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, describe, expect, it, vi } from "vite-plus/test"

import type { SalesWorkSummary } from "@/lib/types"
import { json, page, renderQuotes, urlOf } from "./quotes-test-support"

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
})

const summaries: SalesWorkSummary[] = [
  {
    id: "held-1",
    work_number: "HC-000001",
    kind: "held_cart",
    status: "draft",
    version: 1,
    party_id: null,
    party_name: null,
    total: "10.00",
    line_count: 1,
    updated_at: "2026-09-22T10:00:00Z",
  },
  {
    id: "quote-1",
    work_number: "QT-000001",
    kind: "quotation",
    status: "issued",
    version: 2,
    party_id: "customer-1",
    party_name: "Maya Stores",
    total: "24.00",
    line_count: 2,
    updated_at: "2026-09-21T10:00:00Z",
  },
  {
    id: "order-1",
    work_number: "SO-000001",
    kind: "sales_order",
    status: "fulfilled",
    version: 3,
    party_id: "customer-2",
    party_name: "Doha Shop",
    total: "50.00",
    line_count: 1,
    updated_at: "2026-09-20T10:00:00Z",
  },
]

describe("QuotesPage", () => {
  it.each(["table", "board"] as const)(
    "keeps earlier held sales readable and filterable in %s view",
    async (view) => {
      vi.stubGlobal(
        "fetch",
        vi.fn(async (input: RequestInfo | URL) =>
          urlOf(input).includes("/api/sales-work/page")
            ? page(summaries)
            : json([])
        )
      )
      renderQuotes(
        `/quotes?type=held_cart${view === "board" ? "&view=board" : ""}`
      )
      const link = await screen.findByRole("link", {
        name: /Open HC-000001, Earlier held sale/,
      })
      expect(link).toHaveAttribute("href", "/quotes/held-1")
      expect(screen.queryByRole("link", { name: /QT-000001/ })).toBeNull()
      expect(
        screen.getByRole("combobox", { name: "Filter by type" })
      ).toHaveTextContent("Earlier held sales")
      expect(screen.getByRole("status")).toHaveTextContent(
        "New held sales live in Sell › Held."
      )
    }
  )
  it("finds an older quote by server search, keeps it in the URL and loads the next page", async () => {
    const newer: SalesWorkSummary = {
      ...summaries[1],
      id: "newer",
      work_number: "QT-000250",
      updated_at: "2026-09-29T10:00:00Z",
    }
    const older: SalesWorkSummary = {
      ...newer,
      id: "older",
      work_number: "QT-000001",
      updated_at: "2026-09-01T10:00:00Z",
    }
    const requests: string[] = []
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = urlOf(input)
        if (url.includes("/api/sales-work/page")) {
          requests.push(url)
          const params = new URL(url, "http://local").searchParams
          if (params.get("search") === "QT-000001") return page([older])
          if (params.has("cursor")) return page([older])
          return page([newer], "2026-09-29T10:00:00Z~newer")
        }
        return json([])
      })
    )

    const { router } = renderQuotes()
    const user = userEvent.setup()
    expect(
      await screen.findByRole("link", { name: /QT-000250/ })
    ).toHaveAttribute("href", "/quotes/newer")
    const search = screen.getByRole("textbox", { name: "Search quotes" })
    await user.type(search, "QT-000001")
    expect(
      await screen.findByRole("link", { name: /QT-000001/ })
    ).toBeInTheDocument()
    expect(requests.some((url) => url.includes("search=QT-000001"))).toBe(true)
    await waitFor(() =>
      expect(router.state.location.search).toEqual({ q: "QT-000001" })
    )

    await user.clear(search)
    expect(
      await screen.findByRole("link", { name: /QT-000250/ })
    ).toBeInTheDocument()
    await waitFor(() => expect(router.state.location.search).toEqual({}))
    await user.click(screen.getByRole("button", { name: "Load more quotes" }))
    expect(
      await screen.findByRole("link", { name: /QT-000001/ })
    ).toBeInTheDocument()
    expect(
      screen.queryByRole("button", { name: "Load more quotes" })
    ).toBeNull()
  })

  it("keeps search and direct filters available on mobile", async () => {
    vi.stubGlobal("innerWidth", 390)
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = urlOf(input)
        if (url.includes("/api/sales-work/page")) return page([])
        return json([])
      })
    )

    renderQuotes()
    const user = userEvent.setup()
    const search = await screen.findByRole("textbox", {
      name: "Search quotes",
    })
    expect(search).toHaveAttribute("placeholder", "Search numbers or customers")
    expect(
      screen.getByRole("combobox", { name: "Filter by stage" })
    ).toBeInTheDocument()
    expect(
      screen.getByRole("combobox", { name: "Filter by type" })
    ).toBeInTheDocument()
    expect(
      screen.getByRole("group", { name: "Quotes view" })
    ).toBeInTheDocument()
    expect(screen.getByRole("link", { name: "New quote" })).toHaveAttribute(
      "href",
      "/quotes/new"
    )
    expect(
      await screen.findByRole("heading", { name: "Create your first quote" })
    ).toBeInTheDocument()
    expect(
      screen.getByText(/Quotations and sales orders you save appear here/)
    ).toHaveTextContent("New held sales live in Sell › Held.")
    await user.click(screen.getByRole("button", { name: "Board" }))
    expect(
      screen.getByRole("heading", { name: "Create your first quote" })
    ).toBeInTheDocument()
    expect(screen.queryByRole("region", { name: "Board view" })).toBeNull()
    await user.type(search, "Maya")
    expect(screen.getByRole("textbox", { name: "Search quotes" })).toHaveValue(
      "Maya"
    )
    await user.click(screen.getByRole("button", { name: "Clear search" }))
    expect(search).toHaveValue("")
    expect(search).toHaveFocus()
  })

  it("holds search, type, stage and view in the URL across table and board", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = urlOf(input)
        if (url.includes("/api/sales-work/page")) return page(summaries)
        return json([])
      })
    )

    const { router } = renderQuotes()
    const user = userEvent.setup()
    const search = await screen.findByRole("textbox", {
      name: "Search quotes",
    })
    const table = await screen.findByRole("region", { name: "Table view" })
    expect(
      within(table).getByRole("link", { name: /HC-000001/ })
    ).toBeInTheDocument()

    await user.type(search, "Maya")
    expect(
      await screen.findByRole("link", { name: /QT-000001/ })
    ).toBeInTheDocument()
    expect(screen.queryByRole("link", { name: /HC-000001/ })).toBeNull()
    await user.click(screen.getByRole("button", { name: "Board" }))
    const board = screen.getByRole("region", { name: "Board view" })
    expect(
      within(board).getByRole("link", { name: /QT-000001/ })
    ).toBeInTheDocument()
    await waitFor(() =>
      expect(router.state.location.search).toEqual({
        q: "Maya",
        view: "board",
      })
    )
    await user.click(screen.getByRole("button", { name: "Table" }))
    expect(search).toHaveValue("Maya")

    await user.clear(search)
    const stageFilter = screen.getByRole("combobox", {
      name: "Filter by stage",
    })
    expect(stageFilter).toHaveTextContent("Stage:All")
    await user.click(stageFilter)
    await user.click(await screen.findByRole("option", { name: "Closed" }))
    expect(stageFilter).toHaveTextContent("Stage:Closed")
    expect(
      await screen.findByRole("link", { name: /SO-000001/ })
    ).toBeInTheDocument()
    expect(screen.queryByRole("link", { name: /QT-000001/ })).toBeNull()
    await waitFor(() =>
      expect(router.state.location.search).toEqual({ stage: "closed" })
    )

    await user.click(screen.getByRole("combobox", { name: "Filter by type" }))
    await user.click(
      await screen.findByRole("option", { name: "Sales orders" })
    )
    await waitFor(() =>
      expect(router.state.location.search).toEqual({
        stage: "closed",
        type: "sales_order",
      })
    )
  })

  it("restores filters from a shared URL and clears them together", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = urlOf(input)
        if (url.includes("/api/sales-work/page")) return page(summaries)
        return json([])
      })
    )
    const { router } = renderQuotes(
      "/quotes?q=nothing-matches&type=held_cart&stage=draft&view=board"
    )
    const user = userEvent.setup()
    expect(
      await screen.findByRole("textbox", { name: "Search quotes" })
    ).toHaveValue("nothing-matches")
    expect(
      screen.getByRole("combobox", { name: "Filter by type" })
    ).toHaveTextContent("Earlier held sales")
    expect(
      await screen.findByText(/Try another number, customer, type, or stage/)
    ).toHaveTextContent("New held sales live in Sell › Held.")
    expect(screen.getByRole("button", { name: "Board" })).toHaveAttribute(
      "aria-pressed",
      "true"
    )
    await user.click(
      await screen.findByRole("button", { name: "Clear filters" })
    )
    await waitFor(() =>
      expect(router.state.location.search).toEqual({ view: "board" })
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

  it("labels a customer-declined quotation as Declined in the table and board", async () => {
    const declined: SalesWorkSummary = {
      ...summaries[1],
      quote_state: "declined",
    }
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = urlOf(input)
        if (url.includes("/api/sales-work/page"))
          return page([declined, summaries[2]])
        return json([])
      })
    )
    renderQuotes("/quotes")
    const link = await screen.findByRole("link", { name: /Open QT-000001/ })
    expect(within(link).getAllByText("Declined").length).toBeGreaterThan(0)
    expect(within(link).queryByText("Issued")).toBeNull()
    const order = screen.getByRole("link", { name: /Open SO-000001/ })
    expect(within(order).getAllByText("Fulfilled").length).toBeGreaterThan(0)
    await userEvent.setup().click(screen.getByRole("button", { name: "Board" }))
    const issued = await screen.findByRole("region", { name: "Issued stage" })
    expect(within(issued).getByText("Declined")).toBeInTheDocument()
  })
})
