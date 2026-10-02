import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, describe, expect, it, vi } from "vite-plus/test"

import type { Party } from "@/lib/types"
import { PartyArchiveDialog } from "./party-archive-dialog"

afterEach(() => vi.unstubAllGlobals())

describe("PartyArchiveDialog", () => {
  it("requires review, a reason, and the exact name before archiving", async () => {
    const requests: Array<{ url: string; body: unknown }> = []
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init?: RequestInit) => {
        requests.push({
          url,
          body: typeof init?.body === "string" ? JSON.parse(init.body) : null,
        })
        return new Response(JSON.stringify({ id: "p1", is_active: false }), {
          headers: { "Content-Type": "application/json" },
        })
      })
    )
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    const onArchived = vi.fn(async () => undefined)
    const party = {
      id: "p1",
      display_name: "Acme Supplies",
      is_active: true,
    } as Party
    render(
      <QueryClientProvider client={client}>
        <PartyArchiveDialog
          party={party}
          open
          onOpenChange={vi.fn()}
          onArchived={onArchived}
        />
      </QueryClientProvider>
    )
    const user = userEvent.setup()
    expect(screen.getByText(/Step 1 of 3/)).toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Continue" }))
    expect(screen.getByText(/Step 2 of 3/)).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Continue" })).toBeDisabled()
    await user.type(
      screen.getByRole("textbox", { name: "Reason for archiving" }),
      "No longer trading"
    )
    await user.click(screen.getByRole("button", { name: "Continue" }))
    expect(screen.getByText(/Step 3 of 3/)).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "Archive record" })
    ).toBeDisabled()
    await user.type(
      screen.getByRole("textbox", { name: /Type Acme Supplies to confirm/ }),
      "Acme Supplies"
    )
    await user.click(screen.getByRole("button", { name: "Archive record" }))
    expect(
      await screen.findByText(
        /No customer or supplier record is permanently deleted/
      )
    ).toBeInTheDocument()
    expect(requests[0]).toEqual({
      url: "/api/parties/p1/archive",
      body: { expected_name: "Acme Supplies", reason: "No longer trading" },
    })
    expect(onArchived).toHaveBeenCalled()
  })
})
