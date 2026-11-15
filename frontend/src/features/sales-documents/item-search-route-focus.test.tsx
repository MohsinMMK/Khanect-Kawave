import { act, cleanup, render, screen, waitFor } from "@testing-library/react"
import type { QueryClient } from "@tanstack/react-query"
import { RouterProvider } from "@tanstack/react-router"
import userEvent from "@testing-library/user-event"
import { afterEach, expect, it, vi } from "vite-plus/test"
import type { AuthUser } from "@/lib/types"
import { keys } from "@/lib/query-keys"
import {
  json,
  plannedSale,
  renderQuotes,
  cableVariant,
  deferredResponse,
  urlOf,
} from "@/features/quotes/quotes-test-support"

vi.mock("@/lib/auth", () => ({
  useOptionalAuthUser: () => null,
  useAuth: () => ({
    user: {
      id: "owner-1",
      username: "owner",
      role: "owner",
    } satisfies AuthUser,
    isLoading: false,
    isError: false,
  }),
}))
afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

// A scan before the item catalog loads leaves the line without its unit, so
// the first draft save waits. Scan once the new quote has loaded.
async function loadedItemSearch(queryClient: QueryClient) {
  const input = await screen.findByRole("combobox", { name: "Add item" })
  await waitFor(() => expect(queryClient.isFetching()).toBe(0))
  return input
}

function stubQuoteFocus(delayCreate = false, units?: Promise<Response>) {
  const work = {
    ...plannedSale(),
    status: "draft" as const,
    issued_at: null,
    has_price_changes: false,
  }
  let writes = 0
  const saved = deferredResponse()
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = urlOf(input)
      if (url.endsWith("/api/variants")) return json([cableVariant()])
      if (url.includes("/api/catalog/barcodes/")) return json(cableVariant())
      if (url.endsWith("/api/catalog/base-units"))
        return (
          units ??
          json([
            { id: "unit-each", name: "Each", symbol: "pc", is_active: true },
          ])
        )
      if (url.includes("/api/pricing/resolve"))
        return json({
          price: "12.00",
          source_type: "base",
          source_label: "Base price",
          price_group_id: null,
        })
      if (url.endsWith("/api/sales-work") && init?.method === "POST") {
        writes += 1
        return delayCreate ? saved.promise : json(work)
      }
      if (/\/api\/sales-work\/work-[12]$/.test(url)) {
        if (init?.method === "PUT") writes += 1
        return json({
          ...work,
          id: url.endsWith("work-2") ? "work-2" : "work-1",
          version: writes + 1,
        })
      }
      return json([])
    })
  )
  return { work, saved, writes: () => writes }
}

it("keeps consecutive quote scans focused across the first saved-draft remount", async () => {
  const api = stubQuoteFocus()
  const user = userEvent.setup()
  const { router, queryClient } = renderQuotes("/quotes/new")
  const input = await loadedItemSearch(queryClient)
  await user.type(input, "CABLE-1{Enter}")
  await waitFor(() =>
    expect(router.state.location.pathname).toBe("/quotes/work-1")
  )
  await waitFor(() =>
    expect(screen.getByRole("combobox", { name: "Add item" })).toHaveFocus()
  )
  await user.keyboard("CABLE-1{Enter}")
  await waitFor(() => expect(api.writes()).toBeGreaterThan(1))
  expect(screen.getByRole("combobox", { name: "Add item" })).toHaveFocus()
})

it("keeps a quote line scanned before the unit catalog loads and saves it once the catalog arrives", async () => {
  const units = deferredResponse()
  const api = stubQuoteFocus(false, units.promise)
  const user = userEvent.setup()
  const { router } = renderQuotes("/quotes/new")
  await user.type(
    await screen.findByRole("combobox", { name: "Add item" }),
    "CABLE-1{Enter}"
  )
  // The line stays in the new quote while its unit is unknown; nothing saves
  // until the catalog can complete it.
  expect((await screen.findAllByText(/cable/i)).length).toBeGreaterThan(0)
  expect(api.writes()).toBe(0)
  units.resolve(
    json([{ id: "unit-each", name: "Each", symbol: "pc", is_active: true }])
  )
  // The header and the phone action bar both offer Save draft.
  const [save] = screen.getAllByRole("button", { name: "Save draft" })
  await waitFor(() => expect(save).toBeEnabled())
  await user.click(save)
  await waitFor(() =>
    expect(router.state.location.pathname).toBe("/quotes/work-1")
  )
})

it("does not arm a quote handoff after focus leaves search during first save", async () => {
  for (const destination of ["elsewhere", "tab"]) {
    const api = stubQuoteFocus(true)
    const user = userEvent.setup()
    const { router, queryClient } = renderQuotes("/quotes/new")
    render(<input aria-label="Elsewhere" />)
    await user.type(await loadedItemSearch(queryClient), "CABLE-1{Enter}")
    await waitFor(() => expect(api.writes()).toBe(1))
    if (destination === "tab") {
      await user.tab()
      expect(
        screen.getByRole("button", { name: "Scan with camera" })
      ).toHaveFocus()
    } else {
      await user.click(screen.getByRole("textbox", { name: "Elsewhere" }))
    }
    api.saved.resolve(json(api.work))
    await waitFor(() =>
      expect(router.state.location.pathname).toBe("/quotes/work-1")
    )
    await screen.findByRole("combobox", { name: "Add item" })
    if (destination === "elsewhere")
      expect(screen.getByRole("textbox", { name: "Elsewhere" })).toHaveFocus()
    expect(screen.getByRole("combobox", { name: "Add item" })).not.toHaveFocus()
    cleanup()
  }
})

it("does not hand focus to a different draft while the first save is pending, cached or not", async () => {
  for (const cached of [false, true]) {
    const api = stubQuoteFocus(true)
    const user = userEvent.setup()
    const { router, queryClient, unmount } = renderQuotes("/quotes/new")
    const input = await loadedItemSearch(queryClient)
    if (cached)
      queryClient.setQueryData(keys.salesWorkItem("work-2"), {
        ...api.work,
        id: "work-2",
      })
    await user.type(input, "CABLE-1{Enter}")
    await waitFor(() => expect(api.writes()).toBe(1))
    expect(input).toHaveFocus()
    await act(async () => {
      void router.navigate({
        to: "/quotes/$workId",
        params: { workId: "work-2" },
        replace: true,
        ignoreBlocker: true,
      })
    })
    await waitFor(() =>
      expect(router.state.location.pathname).toBe("/quotes/work-2")
    )
    expect(
      await screen.findByRole("combobox", { name: "Add item" })
    ).not.toHaveFocus()
    unmount()
    await act(async () => {
      api.saved.resolve(json(api.work))
      await api.saved.promise
    })
    cleanup()
  }
})

it("consumes a quote focus handoff even when the mount cannot focus or the quote unmounts, without replay", async () => {
  const api = stubQuoteFocus(true)
  const user = userEvent.setup()
  const { router, queryClient } = renderQuotes("/quotes/new")
  const sourceInput = await loadedItemSearch(queryClient)
  await user.type(sourceInput, "CABLE-1{Enter}")
  await waitFor(() => expect(api.writes()).toBe(1))
  // Simulate a destination whose input cannot take focus. The handoff is
  // still consumed at mount; it must never focus on a later visit.
  const focus = vi
    .spyOn(HTMLInputElement.prototype, "focus")
    .mockImplementation(() => undefined)
  try {
    api.saved.resolve(json(api.work))
    await waitFor(() =>
      expect(router.state.location.pathname).toBe("/quotes/work-1")
    )
    expect(
      await screen.findByRole("combobox", { name: "Add item" })
    ).not.toHaveFocus()
    await act(async () => {
      void router.navigate({
        to: "/quotes/$workId",
        params: { workId: "work-2" },
        ignoreBlocker: true,
      })
    })
    await waitFor(() =>
      expect(router.state.location.pathname).toBe("/quotes/work-2")
    )
    await screen.findByRole("combobox", { name: "Add item" })
    focus.mockRestore()
    expect(screen.getByRole("combobox", { name: "Add item" })).not.toHaveFocus()
    await act(async () => {
      void router.navigate({
        to: "/quotes/$workId",
        params: { workId: "work-1" },
        ignoreBlocker: true,
      })
    })
    await waitFor(() =>
      expect(router.state.location.pathname).toBe("/quotes/work-1")
    )
    expect(
      await screen.findByRole("combobox", { name: "Add item" })
    ).not.toHaveFocus()
  } finally {
    focus.mockRestore()
  }
  cleanup()

  // A new quote that unmounts during its save hands focus to no later editor.
  const unmounted = stubQuoteFocus(true)
  const later = renderQuotes("/quotes/new")
  await user.type(await loadedItemSearch(later.queryClient), "CABLE-1{Enter}")
  await waitFor(() => expect(unmounted.writes()).toBe(1))
  later.unmount()
  await act(async () => {
    unmounted.saved.resolve(json(unmounted.work))
    await unmounted.saved.promise
  })
  await act(async () => {
    void later.router.navigate({
      to: "/quotes/$workId",
      params: { workId: "work-2" },
    })
  })
  render(<RouterProvider router={later.router} />)
  expect(
    await screen.findByRole("combobox", { name: "Add item" })
  ).not.toHaveFocus()
})
