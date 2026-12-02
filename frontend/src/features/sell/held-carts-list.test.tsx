import type { ReactNode } from "react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { beforeEach, describe, expect, it, vi } from "vite-plus/test"
import {
  discardPosHeldCart,
  fetchDiningTables,
  fetchPosHeldCartPage,
} from "@/lib/api"
import type { PosHeldCartSummary } from "@/lib/types"
import { HeldCartsList } from "./held-carts-list"
vi.mock("@/lib/api", () => ({
  discardPosHeldCart: vi.fn(),
  fetchDiningTables: vi.fn(),
  fetchPosHeldCartPage: vi.fn(),
}))
const cart: PosHeldCartSummary = {
  id: "held",
  status: "open",
  version: 3,
  party_id: "party",
  party_name: "Customer",
  line_count: 2,
  estimated_gross: "30.00",
  order_type: null,
  table_label: null,
  guests: null,
  order_number: null,
  kitchen_status: null,
  created_by_user_id: "cashier",
  created_by_name: "Cashier name",
  created_at: "2026-10-09T22:50:43Z",
  updated_at: "2026-10-10T09:00:00Z",
}
function setup(booksRole: boolean, locked = false, tables = false) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  )
  const onResume = vi.fn()
  const { unmount } = render(
    <HeldCartsList
      booksRole={booksRole}
      locked={locked}
      isLocked={() => locked}
      onResume={onResume}
      tables={tables}
    />,
    { wrapper }
  )
  return { onResume, unmount }
}
beforeEach(() => {
  vi.mocked(fetchPosHeldCartPage)
    .mockReset()
    .mockResolvedValue({ items: [cart], next_cursor: null })
  vi.mocked(discardPosHeldCart).mockReset().mockResolvedValue(undefined)
  vi.mocked(fetchDiningTables).mockReset().mockResolvedValue([])
})
describe("held list scope, paging and history-safe discard", () => {
  it("labels server scope and only shows the creator to books roles", async () => {
    for (const booksRole of [true, false]) {
      const { unmount } = setup(booksRole)
      expect(
        await screen.findByText(
          booksRole ? "Everyone’s held sales" : "Your held sales"
        )
      ).toBeInTheDocument()
      await screen.findByRole("rowheader", { name: "Customer" })
      expect(
        Boolean(screen.queryByRole("columnheader", { name: /^Held by/ }))
      ).toBe(booksRole)
      expect(Boolean(screen.queryByText("Cashier name"))).toBe(booksRole)
      unmount()
    }
  })
  it("confirms discard and sends the reviewed version only after confirmation", async () => {
    setup(false)
    const user = userEvent.setup()
    await user.click(await screen.findByRole("button", { name: "Discard" }))
    expect(discardPosHeldCart).not.toHaveBeenCalled()
    expect(
      await screen.findByRole("alertdialog", {
        name: "Discard this held sale?",
      })
    ).toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Keep held sale" }))
    expect(discardPosHeldCart).not.toHaveBeenCalled()
    await user.click(screen.getByRole("button", { name: "Discard" }))
    await user.click(screen.getByRole("button", { name: "Discard held sale" }))
    await waitFor(() =>
      expect(discardPosHeldCart).toHaveBeenCalledWith("held", 3)
    )
  })
  it("shows the Qatar holding time and loads more without dropping the first page", async () => {
    vi.mocked(fetchPosHeldCartPage)
      .mockResolvedValueOnce({ items: [cart], next_cursor: "next" })
      .mockResolvedValueOnce({
        items: [{ ...cart, id: "second", party_name: "Second customer" }],
        next_cursor: null,
      })
    setup(true)
    const time = await screen.findByText("10 Oct 2026, 01:50")
    expect(time.tagName).toBe("TIME")
    expect(time).toHaveAttribute("datetime", cart.created_at)
    const user = userEvent.setup()
    await user.click(
      await screen.findByRole("button", { name: "Load more held sales" })
    )
    expect(await screen.findByText("Second customer")).toBeInTheDocument()
    expect(
      screen.getByRole("rowheader", { name: "Customer" })
    ).toBeInTheDocument()
    expect(fetchPosHeldCartPage).toHaveBeenLastCalledWith("next")
  })
  it("keeps the loaded held sales when Load more fails and retries from the same button", async () => {
    vi.mocked(fetchPosHeldCartPage)
      .mockResolvedValueOnce({ items: [cart], next_cursor: "next" })
      .mockRejectedValueOnce(new Error("Network down"))
      .mockResolvedValueOnce({
        items: [{ ...cart, id: "second", party_name: "Second customer" }],
        next_cursor: null,
      })
    setup(false)
    const user = userEvent.setup()
    await user.click(
      await screen.findByRole("button", { name: "Load more held sales" })
    )
    expect(
      await screen.findByText(
        "More held sales could not be loaded. Use Load more held sales to retry."
      )
    ).toBeInTheDocument()
    expect(
      screen.getByRole("rowheader", { name: "Customer" })
    ).toBeInTheDocument()
    expect(
      screen.queryByRole("button", { name: "Reload held sales" })
    ).not.toBeInTheDocument()
    await user.click(
      screen.getByRole("button", { name: "Load more held sales" })
    )
    expect(await screen.findByText("Second customer")).toBeInTheDocument()
    expect(screen.queryByRole("alert")).not.toBeInTheDocument()
  })
  it("blocks discard/resume during posting and says when nothing is held", async () => {
    const { unmount } = setup(false, true)
    expect(await screen.findByRole("button", { name: "Resume" })).toBeDisabled()
    expect(screen.getByRole("button", { name: "Discard" })).toBeDisabled()
    unmount()
    vi.mocked(fetchPosHeldCartPage).mockResolvedValue({
      items: [],
      next_cursor: null,
    })
    setup(false)
    const empty = await screen.findByText(
      "No held sales yet. Hold a sale to save it here and come back to it later."
    )
    expect(empty.closest('[data-slot="database-empty"]')).not.toBeNull()
  })

  it("lists open orders in table plan order with number, area and kitchen state", async () => {
    const plan = [
      { label: "T1", area: "Terrace", sort_order: 0 },
      { label: "T2", area: "Inside", sort_order: 1 },
      { label: "T3", area: "Terrace", sort_order: 2 },
    ].map((table, index) => ({
      id: `table-${index}`,
      seats: 4,
      updated_at: "2026-12-02T09:00:00Z",
      ...table,
    }))
    vi.mocked(fetchDiningTables).mockResolvedValue(plan)
    const order = (
      id: string,
      table: string | null,
      number: number | null
    ) => ({
      ...cart,
      id,
      order_type: "dine_in" as const,
      table_label: table,
      order_number: number,
      guests: 2,
      kitchen_status: number ? ("sent" as const) : null,
    })
    vi.mocked(fetchPosHeldCartPage).mockResolvedValue({
      items: [
        order("walk-in", null, null),
        order("t2", "T2", 7),
        order("t3", "t3", 8),
        order("t1", "T1", null),
      ],
      next_cursor: null,
    })
    setup(false, false, true)
    await screen.findByRole("rowheader", { name: "#7 · Table T2" })
    await waitFor(() =>
      expect(
        screen.getAllByRole("rowheader").map((cell) => cell.textContent)
      ).toEqual(["Table T1", "#8 · Table t3", "#7 · Table T2", "Customer"])
    )
    expect(screen.getAllByText("Terrace")).toHaveLength(2)
    expect(screen.getByText("Inside")).toBeInTheDocument()
    expect(screen.getAllByText("In the kitchen")).toHaveLength(2)
  })
})
