import type { ReactNode } from "react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { beforeEach, describe, expect, it, vi } from "vite-plus/test"
import { discardPosHeldCart, fetchPosHeldCartPage } from "@/lib/api"
import type { PosHeldCartSummary } from "@/lib/types"
import { HeldCartsList } from "./held-carts-list"
vi.mock("@/lib/api", () => ({
  discardPosHeldCart: vi.fn(),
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
  created_by_user_id: "cashier",
  created_by_name: "Cashier name",
  created_at: "2026-10-09T22:50:43Z",
  updated_at: "2026-10-10T09:00:00Z",
}
function setup(booksRole: boolean, locked = false) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  )
  const onResume = vi.fn()
  render(
    <HeldCartsList
      booksRole={booksRole}
      locked={locked}
      isLocked={() => locked}
      onResume={onResume}
    />,
    { wrapper }
  )
  return { onResume }
}
beforeEach(() => {
  vi.mocked(fetchPosHeldCartPage)
    .mockReset()
    .mockResolvedValue({ items: [cart], next_cursor: null })
  vi.mocked(discardPosHeldCart).mockReset().mockResolvedValue(undefined)
})
describe("held list scope, paging and history-safe discard", () => {
  it("shows the Qatar holding date and time without seconds across midnight", async () => {
    setup(true)
    const time = await screen.findByText("10 Oct 2026, 01:50")
    expect(time.tagName).toBe("TIME")
    expect(time).toHaveAttribute("datetime", cart.created_at)
  })
  it.each([true, false])(
    "labels server scope and only shows creator for booksRole=%s",
    async (booksRole) => {
      setup(booksRole)
      expect(
        await screen.findByText(
          booksRole ? "Everyone’s held sales" : "Your held sales"
        )
      ).toBeInTheDocument()
      await screen.findByText("Customer")
      expect(Boolean(screen.queryByText("Held by Cashier name"))).toBe(
        booksRole
      )
    }
  )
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
  it("uses the cursor to load more without dropping the first page", async () => {
    vi.mocked(fetchPosHeldCartPage)
      .mockResolvedValueOnce({ items: [cart], next_cursor: "next" })
      .mockResolvedValueOnce({
        items: [{ ...cart, id: "second", party_name: "Second customer" }],
        next_cursor: null,
      })
    setup(true)
    const user = userEvent.setup()
    await user.click(await screen.findByRole("button", { name: "Load more" }))
    expect(await screen.findByText("Second customer")).toBeInTheDocument()
    expect(screen.getByText("Customer")).toBeInTheDocument()
    expect(fetchPosHeldCartPage).toHaveBeenLastCalledWith("next")
  })
  it("uses the nothing-yet Empty and blocks discard/resume during posting", async () => {
    setup(false, true)
    expect(await screen.findByRole("button", { name: "Resume" })).toBeDisabled()
    expect(screen.getByRole("button", { name: "Discard" })).toBeDisabled()
  })
  it("uses the nothing-yet Empty for no held sales", async () => {
    vi.mocked(fetchPosHeldCartPage).mockResolvedValue({
      items: [],
      next_cursor: null,
    })
    setup(false)
    const title = await screen.findByText("No held sales yet")
    expect(title.closest('[data-slot="empty"]')).toHaveAttribute(
      "data-kind",
      "nothing-yet"
    )
  })
})
