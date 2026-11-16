import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { useState } from "react"
import { toast } from "@/lib/toast"
import { afterEach, describe, expect, it, vi } from "vite-plus/test"

import { SidebarProvider } from "@/components/ui/sidebar"

import { PeriodsRegister } from "./accounting-periods"
import type { AccountingSearch } from "./accounting-views"
import { suggestedPeriod } from "./suggested-period"
import { pickCalendarDate, shownDate } from "@/test/calendar"
import { formatBusinessDate } from "@/lib/shop-time"
import { openToolbarSearch } from "@/test/toolbar-search"

vi.mock("@/lib/toast", () => ({
  toast: { success: vi.fn(), warning: vi.fn(), error: vi.fn() },
}))

afterEach(() => {
  vi.unstubAllGlobals()
  vi.mocked(toast.success).mockClear()
  window.localStorage.clear()
  window.sessionStorage.clear()
})

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  })
}

type PeriodRow = {
  id: string
  name: string
  starts_on: string
  ends_on: string
  status: string
}

type Calls = { method: string; url: string }[]
type User = ReturnType<typeof userEvent.setup>

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

/** The accounting route's period state, kept as the router would. */
function PeriodsHarness({
  search = "",
  onPeriodBusy,
}: {
  search?: string
  onPeriodBusy?: (busy: boolean) => void
}) {
  const [state, setState] = useState<AccountingSearch>({
    view: "periods",
    q: search || undefined,
  })
  const patch = (next: Partial<AccountingSearch>) =>
    setState((current) => ({ ...current, ...next }))
  return (
    <PeriodsRegister
      search={state}
      onSearchChange={patch}
      onSearchPush={patch}
      onBusyChange={onPeriodBusy}
    />
  )
}

function renderPeriods(props?: {
  search?: string
  onPeriodBusy?: (busy: boolean) => void
}) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  return render(
    <QueryClientProvider client={queryClient}>
      <SidebarProvider>
        <PeriodsHarness {...props} />
      </SidebarProvider>
    </QueryClientProvider>
  )
}

function setupApi(state: {
  periods: PeriodRow[]
  postPeriods?: (
    url: string,
    init?: RequestInit
  ) => Response | Promise<Response> | null
}) {
  const calls: Calls = []
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string, init?: RequestInit) => {
      const method = (init?.method ?? "GET").toUpperCase()
      const url = input
      calls.push({ method, url })
      if (url.endsWith("/api/periods") && method === "GET") {
        return json(state.periods)
      }
      const override = method === "POST" ? state.postPeriods?.(url, init) : null
      if (override) {
        const response = await override
        // A held or overridden success still lands in the stored list.
        if (response.ok) {
          const result = (await response.clone().json()) as PeriodRow
          state.periods = state.periods.some((p) => p.id === result.id)
            ? state.periods.map((p) => (p.id === result.id ? result : p))
            : [...state.periods, result]
        }
        return response
      }
      if (url.endsWith("/api/periods") && method === "POST") {
        const raw = init?.body
        const body = (typeof raw === "string" ? JSON.parse(raw) : {}) as {
          name: string
          starts_on: string
          ends_on: string
        }
        const created: PeriodRow = {
          id: "per-new",
          name: body.name,
          starts_on: body.starts_on,
          ends_on: body.ends_on,
          status: "open",
        }
        state.periods = [...state.periods, created]
        return json(created)
      }
      const closeMatch = url.match(/\/api\/periods\/([^/]+)\/close$/)
      if (closeMatch && method === "POST") {
        state.periods = state.periods.map((period) =>
          period.id === closeMatch[1] ? { ...period, status: "closed" } : period
        )
        return json(state.periods.find((p) => p.id === closeMatch[1]))
      }
      const reopenMatch = url.match(/\/api\/periods\/([^/]+)\/reopen$/)
      if (reopenMatch && method === "POST") {
        state.periods = state.periods.map((period) =>
          period.id === reopenMatch[1] ? { ...period, status: "open" } : period
        )
        return json(state.periods.find((p) => p.id === reopenMatch[1]))
      }
      return json({ error: { code: "not_found", message: url } }, 404)
    })
  )
  return calls
}

function basePeriods(): PeriodRow[] {
  return [
    {
      id: "per-open",
      name: "January",
      starts_on: "2026-01-01",
      ends_on: "2026-01-31",
      status: "open",
    },
    {
      id: "per-closed",
      name: "December",
      starts_on: "2025-12-01",
      ends_on: "2025-12-31",
      status: "closed",
    },
  ]
}

const february: PeriodRow = {
  id: "per-new",
  name: "February",
  starts_on: "2026-02-01",
  ends_on: "2026-02-28",
  status: "open",
}

function postCalls(calls: Calls, suffix: string) {
  return calls.filter(
    (call) => call.method === "POST" && call.url.endsWith(suffix)
  )
}

function listRefetched(calls: Calls) {
  return waitFor(() =>
    expect(
      calls.filter(
        (call) => call.method === "GET" && call.url.endsWith("/api/periods")
      ).length
    ).toBeGreaterThan(1)
  )
}

/** A register row's Open button: the period's name, then its status. */
const OPEN_JANUARY = "Open January, Open"
const OPEN_DECEMBER = "Open December, Closed"

/** New opens Open books as a property page in the side peek. */
async function openCreateSheet(user: User) {
  await user.click(screen.getByRole("button", { name: "Open books" }))
  return screen.findByRole("complementary", { name: "Open books" })
}

async function fillCreateForm(
  user: User,
  sheet: HTMLElement,
  values: { name: string; start: string; end: string }
) {
  // The form starts with a suggested year; replace it.
  await waitFor(() =>
    expect(within(sheet).getByLabelText("Name")).not.toHaveValue("")
  )
  await user.clear(within(sheet).getByLabelText("Name"))
  if (values.name) {
    await user.type(within(sheet).getByLabelText("Name"), values.name)
  }
  await pickCalendarDate(
    user,
    within(sheet).getByLabelText("Starts"),
    values.start
  )
  await pickCalendarDate(user, within(sheet).getByLabelText("Ends"), values.end)
}

/** Opens a period from its row; the side peek is named after it. */
async function openPeriodSheet(user: User, name: string) {
  const label = name === "January" ? OPEN_JANUARY : OPEN_DECEMBER
  await user.click(await screen.findByRole("button", { name: label }))
  return screen.findByRole("complementary", { name: `${name}, period page` })
}

describe("suggestedPeriod", () => {
  const october = new Date("2026-10-17T09:00:00Z")
  const year = (name: string, start: string, end: string): PeriodRow => ({
    id: name,
    name,
    starts_on: start,
    ends_on: end,
    status: "open",
  })

  it("suggests the shop's year, even on New Year's Eve in UTC, and nothing when it cannot", () => {
    expect(suggestedPeriod([], october)).toEqual({
      name: "2026",
      start: "2026-01-01",
      end: "2026-12-31",
    })
    expect(suggestedPeriod([], new Date("2026-12-31T22:00:00Z")).name).toBe(
      "2027"
    )
    // Nothing before the list loads or when every year ahead is taken.
    expect(suggestedPeriod(undefined, october)).toEqual({
      name: "",
      start: "",
      end: "",
    })
    expect(
      suggestedPeriod([year("All", "2026-01-01", "2099-12-31")], october)
    ).toEqual({ name: "", start: "", end: "" })
  })

  it("skips years a period overlaps and fills the free part of this year", () => {
    expect(
      suggestedPeriod(
        [
          year("2026", "2026-01-01", "2026-12-31"),
          year("Jan 2027", "2027-01-01", "2027-01-31"),
        ],
        october
      )
    ).toEqual({ name: "2028", start: "2028-01-01", end: "2028-12-31" })
    expect(
      suggestedPeriod(
        [{ ...year("2026", "2026-01-01", "2026-12-31"), status: "closed" }],
        october
      ).name
    ).toBe("2027")
    // Fills the free part of this year so the books cover today.
    expect(
      suggestedPeriod(
        [
          year("H1 2026", "2025-12-01", "2026-06-30"),
          year("Dec 2026", "2026-12-01", "2026-12-31"),
        ],
        october
      )
    ).toEqual({ name: "2026", start: "2026-07-01", end: "2026-11-30" })
  })
})

describe("PeriodsRegister", () => {
  it("lists each period's name, dates and status as a database table", async () => {
    const user = userEvent.setup()
    setupApi({ periods: basePeriods() })
    renderPeriods()
    const table = await screen.findByRole("table", { name: "All periods" })
    for (const header of ["Name", "Dates", "Status"]) {
      expect(
        within(table).getByRole("columnheader", {
          name: new RegExp(`^${header}`),
        })
      ).toBeInTheDocument()
    }
    // Newest dates first.
    await screen.findAllByRole("button", { name: /^Open (January|December)/ })
    expect(
      screen
        .getAllByRole("button", { name: /^Open (January|December)/ })
        .map((button) => button.getAttribute("aria-label"))
    ).toEqual([OPEN_JANUARY, OPEN_DECEMBER])
    const january = within(table).getByRole("row", { name: /January/ })
    expect(january).toHaveTextContent("Open")
    expect(january).toHaveTextContent(formatBusinessDate("2026-01-01"))
    expect(
      within(table).getByRole("row", { name: /December/ })
    ).toHaveTextContent("Closed")
    // A saved period never changes in a cell.
    expect(within(table).getByDisplayValue("January")).toHaveAttribute(
      "readonly"
    )

    await user.click(screen.getByRole("button", { name: OPEN_JANUARY }))
    const peek = await screen.findByRole("complementary", {
      name: "January, period page",
    })
    expect(
      within(peek).getByRole("textbox", { name: "Period name" })
    ).toHaveAttribute("readonly")
    expect(
      within(peek).getByRole("list", { name: "Period properties" })
    ).toBeInTheDocument()
    expect(within(peek).getByRole("tab", { name: "Details" })).toBeVisible()
    await user.click(within(peek).getByRole("tab", { name: "About" }))
    expect(
      within(peek).getByText(/An accounting period is the dates/)
    ).toBeInTheDocument()
  })

  it("filters by status with its views and searches by name", async () => {
    const user = userEvent.setup()
    setupApi({ periods: basePeriods() })
    renderPeriods()
    await screen.findByRole("button", { name: OPEN_JANUARY })

    await user.click(screen.getByRole("button", { name: "Closed" }))
    await waitFor(() =>
      expect(
        screen.queryByRole("button", { name: OPEN_JANUARY })
      ).not.toBeInTheDocument()
    )
    expect(
      screen.getByRole("button", { name: OPEN_DECEMBER })
    ).toBeInTheDocument()

    await user.click(screen.getByRole("button", { name: "All periods" }))
    const search = await openToolbarSearch(user, "Search periods")
    await user.type(search, "jan")
    await waitFor(() =>
      expect(
        screen.queryByRole("button", { name: OPEN_DECEMBER })
      ).not.toBeInTheDocument()
    )
    expect(
      screen.getByRole("button", { name: OPEN_JANUARY })
    ).toBeInTheDocument()
    await user.clear(search)
    await user.type(search, "nothing")
    expect(await screen.findByText("No matching periods")).toBeInTheDocument()
  })
})

describe("Open books", () => {
  it("prefills the suggested year from the loaded periods", async () => {
    const user = userEvent.setup()
    setupApi({ periods: basePeriods() })
    renderPeriods()
    await screen.findByRole("button", { name: OPEN_JANUARY })
    const sheet = await openCreateSheet(user)
    const suggestion = suggestedPeriod(basePeriods())
    await waitFor(() =>
      expect(within(sheet).getByLabelText("Name")).toHaveValue(suggestion.name)
    )
    expect(within(sheet).getByLabelText("Starts")).toHaveTextContent(
      shownDate(suggestion.start)
    )
    expect(within(sheet).getByLabelText("Ends")).toHaveTextContent(
      shownDate(suggestion.end)
    )
  })

  it("rejects a blank name or an end before the start before any request", async () => {
    const user = userEvent.setup()
    const calls = setupApi({ periods: basePeriods() })
    renderPeriods()
    await screen.findByRole("button", { name: OPEN_JANUARY })
    const sheet = await openCreateSheet(user)
    const submit = within(sheet).getByRole("button", {
      name: "Open the books",
    })

    await fillCreateForm(user, sheet, {
      name: "   ",
      start: "2026-02-01",
      end: "2026-02-28",
    })
    await user.click(submit)
    // A blank name shows under the name itself.
    const blank = await within(sheet).findByRole("alert")
    expect(blank).toHaveTextContent("Period name is required")
    expect(within(sheet).getByLabelText("Name")).toHaveAttribute(
      "aria-invalid",
      "true"
    )
    expect(within(sheet).getByLabelText("Starts")).toHaveTextContent(
      shownDate("2026-02-01")
    )

    // Typing clears the message.
    await user.type(within(sheet).getByLabelText("Name"), "February")
    expect(within(sheet).queryByRole("alert")).not.toBeInTheDocument()

    await fillCreateForm(user, sheet, {
      name: "February",
      start: "2026-02-28",
      end: "2026-02-01",
    })
    await user.click(submit)
    const order = await within(sheet).findByRole("alert")
    expect(order).toHaveTextContent("Not saved")
    expect(order).toHaveTextContent(
      "End date must be on or after the start date"
    )
    expect(postCalls(calls, "/api/periods")).toHaveLength(0)
    expect(
      screen.getByRole("complementary", { name: "Open books" })
    ).toBeVisible()
  })

  it("shows the server create error and retains the draft for recovery", async () => {
    const user = userEvent.setup()
    const calls = setupApi({
      periods: basePeriods(),
      postPeriods: (url) =>
        url.endsWith("/api/periods")
          ? json(
              { error: { code: "overlap", message: "Overlaps January" } },
              422
            )
          : null,
    })
    renderPeriods()
    await screen.findByRole("button", { name: OPEN_JANUARY })
    const sheet = await openCreateSheet(user)
    await fillCreateForm(user, sheet, {
      name: "Overlap",
      start: "2026-01-15",
      end: "2026-02-15",
    })
    await user.click(
      within(sheet).getByRole("button", { name: "Open the books" })
    )
    const alert = await within(sheet).findByRole("alert")
    expect(alert).toHaveTextContent("Not saved")
    expect(alert).toHaveTextContent("Overlaps January")
    expect(postCalls(calls, "/api/periods")).toHaveLength(1)
    expect(within(sheet).getByLabelText("Name")).toHaveValue("Overlap")
    expect(within(sheet).getByLabelText("Starts")).toHaveTextContent(
      shownDate("2026-01-15")
    )
    expect(within(sheet).getByLabelText("Ends")).toHaveTextContent(
      shownDate("2026-02-15")
    )
    expect(
      screen.getByRole("complementary", { name: "Open books" })
    ).toBeVisible()
    expect(toast.success).not.toHaveBeenCalled()
  })

  it("sends one create on double press, locks the page while pending, then turns it into the new period's page", async () => {
    const user = userEvent.setup()
    const gate = deferred<Response>()
    const busyLog: boolean[] = []
    const onPeriodBusy = (busy: boolean) => busyLog.push(busy)
    const calls = setupApi({
      periods: basePeriods(),
      postPeriods: (url) =>
        url.endsWith("/api/periods") ? gate.promise : null,
    })
    renderPeriods({ onPeriodBusy })
    await screen.findByRole("button", { name: OPEN_JANUARY })
    const sheet = await openCreateSheet(user)
    await fillCreateForm(user, sheet, {
      name: "  February ",
      start: "2026-02-01",
      end: "2026-02-28",
    })
    const submit = within(sheet).getByRole("button", {
      name: "Open the books",
    })
    await user.click(submit)
    await user.click(submit)

    await waitFor(() =>
      expect(
        within(sheet).getByRole("button", { name: "Opening…" })
      ).toBeDisabled()
    )
    expect(within(sheet).getByLabelText("Name")).toBeDisabled()
    expect(within(sheet).getByLabelText("Starts")).toBeDisabled()
    expect(within(sheet).getByLabelText("Ends")).toBeDisabled()
    expect(busyLog).toContain(true)
    // Neither Close nor Escape leaves the page while it is saving.
    await user.click(within(sheet).getByRole("button", { name: "Close" }))
    await user.keyboard("{Escape}")
    expect(
      screen.getByRole("complementary", { name: "Open books" })
    ).toBeVisible()

    gate.resolve(json(february))
    await listRefetched(calls)
    // The page becomes February's, and the register lists it.
    await waitFor(() => {
      expect(
        screen.queryByRole("complementary", { name: "Open books" })
      ).not.toBeInTheDocument()
      expect(
        screen.getByRole("complementary", { name: "February, period page" })
      ).toBeVisible()
      // The open row shows its menu in place of its Open button.
      expect(
        screen.getByRole("button", { name: "More for February" })
      ).toBeInTheDocument()
    })
    expect(postCalls(calls, "/api/periods")).toHaveLength(1)
    const sent = vi
      .mocked(fetch)
      .mock.calls.find(
        ([url, init]) =>
          typeof url === "string" &&
          url.endsWith("/api/periods") &&
          init?.method === "POST"
      )
    const body = sent?.[1]?.body
    expect(typeof body === "string" ? JSON.parse(body) : body).toEqual({
      name: "February",
      starts_on: "2026-02-01",
      ends_on: "2026-02-28",
    })
    // The register says it once, naming the period.
    expect(toast.success).toHaveBeenCalledTimes(1)
    expect(toast.success).toHaveBeenCalledWith("Books opened for February")
    await waitFor(() => expect(busyLog.at(-1)).toBe(false))
  })
})

describe("PeriodPeek", () => {
  it("shows the period's details and only the action its status allows", async () => {
    const user = userEvent.setup()
    setupApi({ periods: basePeriods() })
    renderPeriods()
    const open = await openPeriodSheet(user, "January")
    expect(within(open).getByRole("tab", { name: "Details" })).toBeVisible()
    expect(
      within(open).getByRole("button", { name: "Close the books" })
    ).toBeEnabled()
    expect(
      within(open).queryByRole("button", { name: "Reopen the books" })
    ).not.toBeInTheDocument()
    await user.click(within(open).getByRole("button", { name: "Close" }))
    await waitFor(() =>
      expect(
        screen.queryByRole("complementary", { name: "January, period page" })
      ).not.toBeInTheDocument()
    )

    const closed = await openPeriodSheet(user, "December")
    expect(
      within(closed).getByRole("button", { name: "Reopen the books" })
    ).toBeEnabled()
    expect(
      within(closed).queryByRole("button", { name: "Close the books" })
    ).not.toBeInTheDocument()
  })

  it("sends one close on double press, locks the confirmation while pending and closes only after the server result", async () => {
    const user = userEvent.setup()
    const gate = deferred<Response>()
    const busyLog: boolean[] = []
    const onPeriodBusy = (busy: boolean) => busyLog.push(busy)
    const state = { periods: basePeriods() }
    const calls = setupApi({
      periods: state.periods,
      postPeriods: (url) =>
        url.endsWith("/api/periods/per-open/close") ? gate.promise : null,
    })
    renderPeriods({ onPeriodBusy })
    const sheet = await openPeriodSheet(user, "January")
    await user.click(
      within(sheet).getByRole("button", { name: "Close the books" })
    )
    const dialog = await screen.findByRole("alertdialog", {
      name: "Close the books for January?",
    })
    const confirm = within(dialog).getByRole("button", {
      name: "Close the books",
    })
    await user.click(confirm)
    await user.click(confirm)

    await waitFor(() =>
      expect(
        within(dialog).getByRole("button", { name: "Closing…" })
      ).toBeDisabled()
    )
    expect(
      within(dialog).getByRole("button", { name: "Cancel" })
    ).toBeDisabled()
    expect(busyLog).toContain(true)
    await user.keyboard("{Escape}")
    expect(screen.getByRole("alertdialog")).toBeInTheDocument()

    gate.resolve(json({ ...basePeriods()[0], status: "closed" }))
    await waitFor(() =>
      expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument()
    )
    await listRefetched(calls)
    expect(postCalls(calls, "/api/periods/per-open/close")).toHaveLength(1)
    expect(toast.success).toHaveBeenCalledWith("Books closed for January")
    // The sheet now offers the reopen its new status allows.
    const reopened = screen.getByRole("complementary", {
      name: "January, period page",
    })
    expect(
      await within(reopened).findByRole("button", { name: "Reopen the books" })
    ).toBeEnabled()
    await waitFor(() => expect(busyLog.at(-1)).toBe(false))
  })

  it("keeps the close confirmation open on a server failure, lets staff retry and clears the error on Cancel", async () => {
    const user = userEvent.setup()
    let closeAttempts = 0
    const calls = setupApi({
      periods: basePeriods(),
      postPeriods: (url) => {
        if (!url.endsWith("/api/periods/per-open/close")) return null
        closeAttempts += 1
        return closeAttempts < 3
          ? json(
              { error: { code: "has_draft", message: "Period has drafts" } },
              422
            )
          : null
      },
    })
    renderPeriods()
    const sheet = await openPeriodSheet(user, "January")
    await user.click(
      within(sheet).getByRole("button", { name: "Close the books" })
    )
    let dialog = await screen.findByRole("alertdialog")
    await user.click(
      within(dialog).getByRole("button", { name: "Close the books" })
    )
    expect(await within(dialog).findByRole("alert")).toHaveTextContent(
      "Period has drafts"
    )
    expect(screen.getByRole("alertdialog")).toBeInTheDocument()

    // Retry inside the same confirmation.
    await user.click(
      within(dialog).getByRole("button", { name: "Close the books" })
    )
    await waitFor(() => expect(closeAttempts).toBe(2))
    expect(await within(dialog).findByRole("alert")).toHaveTextContent(
      "Period has drafts"
    )

    // Cancel dismisses it, and a fresh confirmation starts without the error.
    await user.click(within(dialog).getByRole("button", { name: "Cancel" }))
    await waitFor(() =>
      expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument()
    )
    const again = screen.getByRole("complementary", {
      name: "January, period page",
    })
    await user.click(
      within(again).getByRole("button", { name: "Close the books" })
    )
    dialog = await screen.findByRole("alertdialog")
    expect(within(dialog).queryByRole("alert")).not.toBeInTheDocument()
    await user.click(
      within(dialog).getByRole("button", { name: "Close the books" })
    )
    await waitFor(() =>
      expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument()
    )
    await listRefetched(calls)
    expect(closeAttempts).toBe(3)
    expect(toast.success).toHaveBeenCalledTimes(1)
  })

  it("sends one reopen on double press and keeps the sheet open while it is pending", async () => {
    const user = userEvent.setup()
    const gate = deferred<Response>()
    const busyLog: boolean[] = []
    const onPeriodBusy = (busy: boolean) => busyLog.push(busy)
    const calls = setupApi({
      periods: basePeriods(),
      postPeriods: (url) =>
        url.endsWith("/api/periods/per-closed/reopen") ? gate.promise : null,
    })
    renderPeriods({ onPeriodBusy })
    const sheet = await openPeriodSheet(user, "December")
    const reopen = within(sheet).getByRole("button", {
      name: "Reopen the books",
    })
    await user.click(reopen)
    await user.click(reopen)

    await waitFor(() =>
      expect(
        within(sheet).getByRole("button", { name: "Reopening…" })
      ).toBeDisabled()
    )
    expect(busyLog).toContain(true)
    // Neither Close nor Escape leaves the peek while the reopen is saving,
    // and the layout and sibling steps wait with it.
    await user.click(within(sheet).getByRole("button", { name: "Close" }))
    await user.keyboard("{Escape}")
    expect(
      screen.getByRole("complementary", { name: "December, period page" })
    ).toBeVisible()
    expect(
      within(sheet).queryByRole("button", { name: "Previous period" })
    ).not.toBeInTheDocument()

    gate.resolve(json({ ...basePeriods()[1], status: "open" }))
    await listRefetched(calls)
    expect(
      await within(sheet).findByRole("button", { name: "Close the books" })
    ).toBeEnabled()
    expect(postCalls(calls, "/api/periods/per-closed/reopen")).toHaveLength(1)
    expect(toast.success).toHaveBeenCalledWith("Books reopened for December")
    await waitFor(() => expect(busyLog.at(-1)).toBe(false))
  })

  it("shows the reopen server error inline and lets staff retry", async () => {
    const user = userEvent.setup()
    let attempts = 0
    setupApi({
      periods: basePeriods(),
      postPeriods: (url) => {
        if (!url.endsWith("/api/periods/per-closed/reopen")) return null
        attempts += 1
        return attempts === 1
          ? json(
              {
                error: {
                  code: "locked",
                  message: "Reopen temporarily unavailable",
                },
              },
              422
            )
          : null
      },
    })
    renderPeriods()
    const sheet = await openPeriodSheet(user, "December")
    await user.click(
      within(sheet).getByRole("button", { name: "Reopen the books" })
    )
    const alert = await within(sheet).findByRole("alert")
    expect(alert).toHaveTextContent("Not reopened")
    expect(alert).toHaveTextContent("Reopen temporarily unavailable")
    expect(toast.success).not.toHaveBeenCalled()
    const retry = within(sheet).getByRole("button", {
      name: "Reopen the books",
    })
    expect(retry).toBeEnabled()
    await user.click(retry)
    await waitFor(() => expect(attempts).toBe(2))
    await waitFor(() =>
      expect(within(sheet).queryByRole("alert")).not.toBeInTheDocument()
    )
    expect(toast.success).toHaveBeenCalledWith("Books reopened for December")
  })
})
