import { render, screen, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { describe, expect, it, vi } from "vite-plus/test"

import type {
  StocktakeLine,
  StocktakeSession,
  StocktakeSummary,
} from "@/lib/types"
import { StocktakeBrowser } from "./stocktake-browser"

function line(
  overrides: Partial<StocktakeLine> & { id: string }
): StocktakeLine {
  return {
    variant_id: `variant-${overrides.id}`,
    sku: `SKU-${overrides.id}`,
    variant_name: `Variant ${overrides.id}`,
    product_name: `Product ${overrides.id}`,
    tracking_mode: "quantity",
    device_id: null,
    device_status: null,
    expected_quantity: "10.0000",
    expected_unit_cost: "5.00",
    expected_value: "50.00",
    counted_quantity: null,
    variance_quantity: null,
    variance_value: null,
    recount_confirmed: false,
    ...overrides,
  }
}

function session(overrides: Partial<StocktakeSession> = {}): StocktakeSession {
  return {
    id: "stocktake-1",
    location_id: "loc-1",
    location_code: "MAIN",
    location_name: "Current location",
    status: "draft",
    version: 1,
    snapshot_at: "2026-09-20T10:00:00Z",
    note: "Counter check",
    stale: false,
    recount_required: false,
    approval_reason: "",
    posted_document_id: null,
    posted_at: null,
    lines: [
      line({
        id: "short",
        product_name: "Counter product",
        variant_name: "Quantity stock",
        sku: "QTY-1",
        counted_quantity: "8",
        variance_quantity: "-2",
      }),
      line({
        id: "exact",
        product_name: "Counter product",
        variant_name: "Exact stock",
        sku: "QTY-2",
        counted_quantity: "10.0000",
        variance_quantity: "0.0000",
      }),
      line({
        id: "zero",
        product_name: "Counter product",
        variant_name: "Zero stock",
        sku: "QTY-3",
        counted_quantity: "0",
        variance_quantity: "-10.0000",
      }),
      line({
        id: "bulk",
        product_name: "Bulk product",
        variant_name: "Bulk stock",
        sku: "BULK-7",
        expected_quantity: "9007199254740992.0000",
        counted_quantity: "9007199254740992.0001",
        variance_quantity: "0.0001",
      }),
      line({
        id: "phonecard",
        product_name: "Phone card",
        variant_name: "Top-up",
        sku: "TOPUP-0",
        expected_quantity: "1.0000",
        counted_quantity: "0",
        variance_quantity: "-1.0000",
      }),
      line({
        id: "buds",
        product_name: "Earbuds",
        variant_name: "Buds Pro",
        sku: "BUDS-4",
        expected_quantity: "4.0000",
        counted_quantity: "4.0000",
        variance_quantity: "0.0000",
      }),
      line({
        id: "open",
        product_name: "Shelf product",
        variant_name: "Open stock",
        sku: "SHELF-9",
        counted_quantity: null,
        variance_quantity: null,
      }),
      line({
        id: "device",
        product_name: "Phone product",
        variant_name: "Phone 12",
        sku: "PHONE-1",
        tracking_mode: "serialized",
        device_id: "3fa85f64-5717-4562-b3c3-2c963f66afa6",
        counted_quantity: null,
        variance_quantity: null,
      }),
    ],
    created_at: "2026-09-20T10:00:00Z",
    updated_at: "2026-09-20T10:00:00Z",
    ...overrides,
  }
}

function summary(overrides: Partial<StocktakeSummary> = {}): StocktakeSummary {
  return {
    id: "stocktake-1",
    location_id: "loc-1",
    location_code: "MAIN",
    location_name: "Current location",
    status: "draft",
    version: 1,
    snapshot_at: "2026-09-20T10:00:00Z",
    note: "Counter check",
    stale: false,
    approval_reason: "",
    posted_document_id: null,
    counted_lines: 3,
    created_at: "2026-09-20T10:00:00Z",
    updated_at: "2026-09-20T10:00:00Z",
    ...overrides,
  }
}

function renderBrowser(
  active: StocktakeSession,
  sessions?: StocktakeSummary[]
) {
  const props = {
    sessions: sessions ?? [summary()],
    selectedId: active.id,
    selectedSession: active,
    detailPending: false,
    detailError: null,
    onRetryDetail: vi.fn(),
    onSelect: vi.fn(),
    onOpen: vi.fn(),
    onContinue: vi.fn(),
    mobileDrawerOpen: false,
    onMobileDrawerOpenChange: vi.fn(),
    editorOpen: false,
    wide: true,
    deviceLabel: (deviceId: string) =>
      ({
        "0012ab34-0000-4000-8000-000000000001": "356000000000011",
        "0012ab34-0000-4000-8000-000000000002": "SN-PHONE-2",
      })[deviceId] ?? "Device",
  }
  return render(<StocktakeBrowser {...props} />)
}

function reviewSection() {
  const heading = screen.getByRole("heading", { name: "Review lines" })
  return heading.closest("div")?.parentElement as HTMLElement
}

function review() {
  return within(reviewSection())
}

function reviewList() {
  return review().getAllByRole("listitem")
}

describe("StocktakeBrowser line review", () => {
  it("keeps zero-variance approval posted when later stock moves", () => {
    renderBrowser(
      session({
        approval_reason: "count_correction",
        posted_at: "2026-09-20T11:00:00Z",
        posted_document_id: null,
        stale: true,
      }),
      [summary({ approval_reason: "count_correction", stale: true })]
    )

    expect(screen.getAllByText("Applied")).toHaveLength(3)
    expect(
      screen.getByText("Applied. This stock count can no longer be changed.")
    ).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "View stock count" })
    ).toBeInTheDocument()
    expect(
      screen.queryByRole("button", { name: "Continue counting" })
    ).toBeNull()
    expect(screen.queryByText("Stale")).toBeNull()
    expect(screen.queryByText(/Rebase and confirm the recount/)).toBeNull()
  })

  it("shows filtered lines against session totals with exact quantities", async () => {
    const user = userEvent.setup()
    renderBrowser(session())

    expect(
      screen.getByText("Showing 8 of 8 lines · 6 of 8 counted")
    ).toBeInTheDocument()

    await user.type(
      screen.getByRole("textbox", { name: "Search count lines" }),
      "QTY-1"
    )
    expect(
      screen.getByText("Showing 1 of 8 lines · 6 of 8 counted")
    ).toBeInTheDocument()
    // Exact decimal strings render verbatim, never float-normalized.
    expect(reviewList()).toHaveLength(1)
    expect(review().getByText(/QTY-1/)).toBeInTheDocument()
    expect(within(reviewList()[0]).getByText("8")).toBeInTheDocument()
    expect(review().queryByText(/SHELF-9/)).toBeNull()
  })

  it("searches real names and SKUs, never device UUIDs", async () => {
    const user = userEvent.setup()
    renderBrowser(session())
    const search = screen.getByRole("textbox", { name: "Search count lines" })

    await user.type(search, "phone product")
    expect(reviewList()).toHaveLength(1)
    expect(review().getByText(/PHONE-1/)).toBeInTheDocument()

    // device_id is an internal UUID, not a searchable identifier.
    await user.clear(search)
    await user.type(search, "3fa85f64-5717-4562-b3c3-2c963f66afa6")
    expect(screen.getByText("No matching lines")).toBeInTheDocument()

    await user.clear(search)
    await user.type(search, "shelf product")
    expect(reviewList()).toHaveLength(1)
    expect(review().getByText(/SHELF-9/)).toBeInTheDocument()
  })

  it("tells device units of one item apart by IMEI or serial number", () => {
    renderBrowser(
      session({
        lines: [
          line({
            id: "unit-a",
            product_name: "Phone product",
            variant_name: "Phone product",
            sku: "PHONE-1",
            tracking_mode: "serialized",
            device_id: "0012ab34-0000-4000-8000-000000000001",
          }),
          line({
            id: "unit-b",
            product_name: "Phone product",
            variant_name: "Phone product",
            sku: "PHONE-1",
            tracking_mode: "serialized",
            device_id: "0012ab34-0000-4000-8000-000000000002",
          }),
          line({ id: "qty", sku: "QTY-1" }),
        ],
      })
    )

    const rows = reviewList()
    expect(rows).toHaveLength(3)
    expect(within(rows[0]).getByText("356000000000011")).toBeInTheDocument()
    expect(within(rows[1]).getByText("SN-PHONE-2")).toBeInTheDocument()
    expect(within(rows[2]).queryByText(/0012ab34/)).toBeNull()
    expect(screen.queryByText(/0012ab34/)).toBeNull()
  })

  it("treats zero counts as counted and only exact non-zero variance as variance", async () => {
    const user = userEvent.setup()
    renderBrowser(session())

    await user.click(screen.getByRole("tab", { name: "Uncounted" }))
    const uncounted = reviewList()
    expect(uncounted).toHaveLength(2)
    expect(review().getByText(/SHELF-9/)).toBeInTheDocument()
    expect(review().getByText(/PHONE-1/)).toBeInTheDocument()
    // Zero and exact-quantity counts stay counted, never leak into uncounted.
    expect(review().queryByText(/QTY-2/)).toBeNull()
    expect(review().queryByText(/QTY-3/)).toBeNull()
    expect(
      screen.getByText("Showing 2 of 8 lines · 6 of 8 counted")
    ).toBeInTheDocument()

    await user.click(screen.getByRole("tab", { name: "Variance" }))
    const variance = reviewList()
    expect(variance).toHaveLength(4)
    expect(review().getByText(/QTY-1/)).toBeInTheDocument()
    expect(review().getByText(/QTY-3/)).toBeInTheDocument()
    expect(review().getByText(/BULK-7/)).toBeInTheDocument()
    // Exact "0.0000" variance is zero, not a variance.
    expect(review().queryByText(/QTY-2/)).toBeNull()
  })

  it("keeps full precision on large quantities without float arithmetic", async () => {
    const user = userEvent.setup()
    renderBrowser(session())
    const search = screen.getByRole("textbox", { name: "Search count lines" })

    await user.type(search, "BULK-7")
    const items = reviewList()
    expect(items).toHaveLength(1)
    const item = within(items[0])
    // Complete strings verbatim; float64 would collapse .0001 at 2^53.
    expect(item.getByText("9007199254740992.0001")).toBeInTheDocument()
    expect(item.getByText("9007199254740992.0000")).toBeInTheDocument()
    expect(item.getByText("0.0001")).toBeInTheDocument()
    expect(item.getByText("Counted:")).toBeInTheDocument()
    expect(item.getByText("Should be:")).toBeInTheDocument()
    expect(item.getByText("Difference:")).toBeInTheDocument()

    await user.clear(search)
    await user.click(screen.getByRole("tab", { name: "Variance" }))
    expect(review().getByText(/BULK-7/)).toBeInTheDocument()
  })

  it("exposes keyboard labels for search and filters", async () => {
    const user = userEvent.setup()
    renderBrowser(session())

    const search = screen.getByRole("textbox", { name: "Search count lines" })
    expect(search).toHaveAttribute("placeholder", "Search name or item code")
    expect(
      screen.getByRole("tablist", { name: "Filter count lines" })
    ).toBeInTheDocument()

    const varianceTab = screen.getByRole("tab", { name: "Variance" })
    varianceTab.focus()
    expect(varianceTab).toHaveFocus()
    await user.keyboard("{Enter}")
    expect(varianceTab).toHaveAttribute("aria-selected", "true")
    expect(reviewList()).toHaveLength(4)
  })

  it("recovers from no match by clearing search and filters", async () => {
    const user = userEvent.setup()
    renderBrowser(session())

    await user.click(screen.getByRole("tab", { name: "Variance" }))
    await user.type(
      screen.getByRole("textbox", { name: "Search count lines" }),
      "no-such-sku"
    )
    expect(screen.getByText("No matching lines")).toBeInTheDocument()
    expect(
      screen.getByText("Showing 0 of 8 lines · 6 of 8 counted")
    ).toBeInTheDocument()

    await user.click(
      screen.getByRole("button", { name: "Clear search and filters" })
    )
    expect(
      screen.getByRole("textbox", { name: "Search count lines" })
    ).toHaveValue("")
    expect(screen.getByRole("tab", { name: "All" })).toHaveAttribute(
      "aria-selected",
      "true"
    )
    expect(reviewList()).toHaveLength(8)
    expect(
      screen.getByText("Showing 8 of 8 lines · 6 of 8 counted")
    ).toBeInTheDocument()
  })

  it("resets search and filter when the selected session changes", async () => {
    const user = userEvent.setup()
    const first = session()
    const second = session({
      id: "stocktake-2",
      note: "Second draft",
      lines: [line({ id: "solo", sku: "SOLO-1", counted_quantity: null })],
    })
    const { rerender } = render(
      <StocktakeBrowser
        sessions={[
          summary(),
          summary({ id: "stocktake-2", note: "Second draft" }),
        ]}
        selectedId={first.id}
        selectedSession={first}
        detailPending={false}
        detailError={null}
        onRetryDetail={vi.fn()}
        onSelect={vi.fn()}
        onOpen={vi.fn()}
        onContinue={vi.fn()}
        mobileDrawerOpen={false}
        onMobileDrawerOpenChange={vi.fn()}
        editorOpen={false}
        wide
      />
    )

    await user.type(
      screen.getByRole("textbox", { name: "Search count lines" }),
      "QTY-1"
    )
    await user.click(screen.getByRole("tab", { name: "Variance" }))
    expect(reviewList()).toHaveLength(1)

    rerender(
      <StocktakeBrowser
        sessions={[
          summary(),
          summary({ id: "stocktake-2", note: "Second draft" }),
        ]}
        selectedId={second.id}
        selectedSession={second}
        detailPending={false}
        detailError={null}
        onRetryDetail={vi.fn()}
        onSelect={vi.fn()}
        onOpen={vi.fn()}
        onContinue={vi.fn()}
        mobileDrawerOpen={false}
        onMobileDrawerOpenChange={vi.fn()}
        editorOpen={false}
        wide
      />
    )
    expect(
      screen.getByRole("textbox", { name: "Search count lines" })
    ).toHaveValue("")
    expect(screen.getByRole("tab", { name: "All" })).toHaveAttribute(
      "aria-selected",
      "true"
    )
    expect(
      screen.getByText("Showing 1 of 1 lines · 0 of 1 counted")
    ).toBeInTheDocument()
    expect(review().getByText(/SOLO-1/)).toBeInTheDocument()
  })

  it("LTR-isolates exact quantities, labels, and progress phrases", () => {
    // Narrow markup regression only; JSDOM cannot prove browser bidi order.
    renderBrowser(session())

    const scope = screen.getByRole("status").querySelector("bdi[dir='ltr']")
    expect(scope).toHaveTextContent("Showing 8 of 8 lines · 6 of 8 counted")

    const progress = screen.getByText("6 / 8 lines")
    expect(progress.tagName).toBe("BDI")
    expect(progress).toHaveAttribute("dir", "ltr")

    // Parent RTL phone case: variance -1.0000 rendered as 1.0000-.
    const variance = review().getByText("-1.0000")
    expect(variance.tagName).toBe("BDI")
    expect(variance).toHaveAttribute("dir", "ltr")
    expect(variance).toHaveTextContent("-1.0000")
    const zeroCount = review().getAllByText("0")[0]
    expect(zeroCount.closest("bdi")).toHaveAttribute("dir", "ltr")

    const label = review().getAllByText("Difference:")[0]
    expect(label.closest("bdi")).toHaveAttribute("dir", "ltr")
  })

  it("names the empty snapshot distinctly from no-match", () => {
    renderBrowser(session({ lines: [] }))
    expect(
      screen.getByText("Nothing to count here. No expected items to review.")
    ).toBeInTheDocument()
    expect(
      screen.getByText("Showing 0 of 0 lines · 0 of 0 counted")
    ).toBeInTheDocument()
    expect(screen.queryByText("No matching lines")).toBeNull()
  })
})
