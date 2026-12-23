import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { useEffect, useState, type ReactNode } from "react"
import { act, cleanup, render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test"

import type {
  CalEvent,
  EventPanelProps,
  KloqChange,
  KloqProps,
} from "@/components/kloq"
import { SidebarProvider } from "@/components/ui/sidebar"
import { AppearanceProvider } from "@/lib/appearance-context"
import { ApiRequestError } from "@/lib/http"

import type {
  ActivityEntry,
  CalendarAppDate,
  CalendarEventView,
  CalendarRange,
} from "./calendar-api"
import { CalendarPlanError } from "./calendar-mapping"
import type { CalendarSearch } from "./calendar-search"
import { CalendarWorkspace } from "./calendar-workspace"

/*
 * kloq itself needs layout jsdom lacks, so a stand-in takes its place: it
 * keeps the props the page passes, draws each event as a button the way
 * kloq's chips are marked (`data-cal-event`), and reports a click on one
 * through `onEventClick` only where kloq does, in the day and week grids
 * (week is kloq's default view). In month and the other views the page's
 * own click handler must open it. Saves go through the page's own
 * `onCommit`, exactly as kloq's controlled store calls it.
 */
const kloq = vi.hoisted(() => ({ props: null as KloqProps | null }))
vi.mock("@/components/kloq", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/components/kloq")>()
  const { createElement } = await import("react")
  function StandInKloq(props: KloqProps) {
    kloq.props = props
    const reportsClicks =
      props.view === undefined || props.view === "day" || props.view === "week"
    return createElement(
      "div",
      null,
      ...(props.events ?? []).map((event) =>
        createElement(
          "button",
          {
            key: event.id,
            type: "button",
            "data-cal-event": event.id,
            onClick: reportsClicks
              ? () => props.onEventClick?.(event, event.id)
              : undefined,
          },
          event.title
        )
      ),
      props.children
    )
  }
  StandInKloq.Toolbar = ({
    className,
    children,
  }: {
    className?: string
    children?: React.ReactNode
  }) => createElement("div", { className }, children)
  StandInKloq.Nav = () => null
  return { ...actual, Kloq: StandInKloq }
})

const api = vi.hoisted(() => ({
  fetchCalendarRange: vi.fn(),
  fetchCalendarActivity: vi.fn(),
  fetchCalendarActivityDay: vi.fn(),
  createCalendarEvent: vi.fn(),
  updateCalendarEvent: vi.fn(),
  removeCalendarEvent: vi.fn(),
}))
vi.mock("./calendar-api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./calendar-api")>()),
  ...api,
}))

const navigate = vi.hoisted(() => vi.fn())
vi.mock("@tanstack/react-router", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@tanstack/react-router")>()),
  useNavigate: () => navigate,
  Link: ({
    children,
    to,
    params,
    search,
    className,
  }: {
    children: ReactNode
    to: string
    params?: Record<string, string>
    search?: Record<string, string>
    className?: string
  }) => (
    <a
      href={`${to}${params ? `#${Object.values(params).join("/")}` : ""}${
        search ? `?${new URLSearchParams(search)}` : ""
      }`}
      className={className}
    >
      {children}
    </a>
  ),
}))

vi.mock("@/lib/auth", () => ({
  useOptionalAuthUser: () => ({
    id: "user-1",
    identity: { email: "a@shop.qa" },
  }),
  useAuth: () => ({ user: { id: "user-1", identity: { email: "a@shop.qa" } } }),
}))

const toasts = vi.hoisted(() => ({
  error: vi.fn(),
  info: vi.fn(),
  success: vi.fn(),
  warning: vi.fn(),
}))
vi.mock("@/lib/toast", () => ({ toast: toasts }))

const NOVEMBER = { start: new Date(2026, 10, 1), end: new Date(2026, 11, 1) }
const DECEMBER = { start: new Date(2026, 11, 1), end: new Date(2027, 0, 1) }

function staffEvent(
  id: string,
  title: string,
  overrides: Partial<CalendarEventView> = {}
): CalendarEventView {
  return {
    id,
    title,
    description: null,
    location: null,
    meeting_url: null,
    color: null,
    calendar_id: null,
    busy: null,
    all_day: false,
    start: "2026-11-03T09:00:00+03:00",
    end: "2026-11-03T10:00:00+03:00",
    time_zone: null,
    rrule: null,
    exdates: null,
    recurrence_id: null,
    reminders: null,
    attendees: null,
    organizer: null,
    resource_user_id: null,
    version: 3,
    created_by_user_id: "user-1",
    created_by_name: "Amal",
    created_at: "2026-11-01T08:00:00Z",
    updated_by_name: "Amal",
    updated_at: "2026-11-01T08:00:00Z",
    ...overrides,
  }
}

const STOCK_COUNT = staffEvent("ev-0001stock", "Stock count")
const DECEMBER_VISIT = staffEvent("ev-0002visit", "Supplier visit", {
  start: "2026-12-08T09:00:00+03:00",
  end: "2026-12-08T10:00:00+03:00",
})
const INVOICE_DUE: CalendarAppDate = {
  kind: "invoice_due",
  date: "2026-11-20",
  id: "invoice_due:doc-1",
  label: "INV-0042",
  party_name: null,
  target: { type: "document", id: "doc-1" },
}

function rangeOf(
  events: CalendarEventView[],
  dates: CalendarAppDate[] = []
): CalendarRange {
  return {
    events,
    events_truncated: false,
    people: [],
    dates,
    dates_truncated: false,
  }
}

/** Server ranges by their `from` day. */
let ranges: Record<string, CalendarRange>

beforeEach(() => {
  ranges = {
    "2026-11-01": rangeOf([STOCK_COUNT], [INVOICE_DUE]),
    "2026-12-01": rangeOf([DECEMBER_VISIT]),
  }
  api.fetchCalendarRange.mockImplementation(async (from: string) => {
    const range = ranges[from]
    if (!range) throw new Error(`No range from ${from}`)
    return range
  })
  api.fetchCalendarActivity.mockResolvedValue({ days: [] })
  api.fetchCalendarActivityDay.mockResolvedValue({
    entries: [],
    next_cursor: null,
  })
})

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
  kloq.props = null
})

function props(): KloqProps {
  if (!kloq.props) throw new Error("The calendar has not rendered.")
  return kloq.props
}

function titles(): string[] {
  return (props().events ?? []).map((event) => event.title)
}

function shown(id: string): CalEvent {
  const event = props().events?.find((candidate) => candidate.id === id)
  if (!event) throw new Error(`${id} is not shown`)
  return event
}

function commit(change: KloqChange): Promise<void> {
  let saving!: Promise<void>
  act(() => {
    saving = props().onCommit?.(change) as Promise<void>
  })
  return saving
}

function rename(id: string, title: string): Promise<void> {
  return commit({ type: "update", id, patch: { title }, prev: shown(id) })
}

function showRange(range: { start: Date; end: Date }) {
  act(() => props().onRangeChange?.(range.start, range.end))
}

/** What the route does: the page's address, merged patch by patch. */
let latestSearch: CalendarSearch
function CalendarAtAddress({ initial }: { initial: CalendarSearch }) {
  const [search, setSearch] = useState(initial)
  useEffect(() => {
    latestSearch = search
  }, [search])
  return (
    <CalendarWorkspace
      search={search}
      onSearchChange={(patch) =>
        setSearch((previous) => ({ ...previous, ...patch }))
      }
    />
  )
}

async function renderCalendar(
  initial: CalendarSearch = {},
  { theme }: { theme?: "light" | "dark" } = {}
) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  // The provider reads the saved choice first; an empty store means System.
  if (theme) window.localStorage.setItem("theme", theme)
  const page = (
    <SidebarProvider>
      <CalendarAtAddress initial={initial} />
    </SidebarProvider>
  )
  render(
    <QueryClientProvider client={client}>
      {theme ? (
        <AppearanceProvider defaultTheme={theme}>{page}</AppearanceProvider>
      ) : (
        page
      )}
    </QueryClientProvider>
  )
  showRange(NOVEMBER)
  await waitFor(() => expect(titles()).toContain("Stock count"))
}

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (error: unknown) => void
  const promise = new Promise<T>((settle, fail) => {
    resolve = settle
    reject = fail
  })
  return { promise, resolve, reject }
}

describe("CalendarWorkspace saving", () => {
  it("reverts a failed save and the one queued after it, with one message", async () => {
    await renderCalendar()
    const first = deferred<CalendarEventView>()
    api.updateCalendarEvent.mockReturnValueOnce(first.promise)

    const saveFirst = rename(STOCK_COUNT.id, "Stock count (shelves)")
    const saveSecond = rename(STOCK_COUNT.id, "Stock count (shelves, back)")
    expect(shown(STOCK_COUNT.id).title).toBe("Stock count (shelves, back)")
    expect(api.updateCalendarEvent).toHaveBeenCalledTimes(1)

    await act(async () => {
      first.reject(
        new ApiRequestError("Changed elsewhere", 409, "version_conflict")
      )
      await Promise.allSettled([saveFirst, saveSecond])
    })

    await expect(saveFirst).rejects.toBeInstanceOf(ApiRequestError)
    await expect(saveSecond).rejects.toBeInstanceOf(ApiRequestError)
    // The queued save was never sent.
    expect(api.updateCalendarEvent).toHaveBeenCalledTimes(1)
    await waitFor(() => expect(shown(STOCK_COUNT.id).title).toBe("Stock count"))
    expect(toasts.error).toHaveBeenCalledTimes(1)
    expect(toasts.error).toHaveBeenCalledWith(
      "Someone else changed this event. The calendar now shows the latest version.",
      { id: "calendar-save" }
    )
  })

  it("removes what a failed batch already created", async () => {
    await renderCalendar()
    const added: CalEvent = {
      id: "ev-0003split",
      title: "Stock count (part two)",
      start: "2026-11-04T09:00:00+03:00",
      end: "2026-11-04T10:00:00+03:00",
    }
    api.createCalendarEvent.mockImplementationOnce(
      async (id: string, input: { title: string }) =>
        staffEvent(id, input.title, { version: 1 })
    )
    api.updateCalendarEvent.mockRejectedValueOnce(
      new ApiRequestError("Changed elsewhere", 409, "version_conflict")
    )
    api.removeCalendarEvent.mockResolvedValueOnce(undefined)

    const save = commit({
      type: "batch",
      changes: [
        {
          type: "update",
          id: STOCK_COUNT.id,
          patch: { title: "Stock count (part one)" },
          prev: shown(STOCK_COUNT.id),
        },
        { type: "add", event: added },
      ],
    })
    await act(async () => {
      await save.catch(() => undefined)
    })

    await expect(save).rejects.toBeInstanceOf(ApiRequestError)
    await waitFor(() =>
      expect(api.removeCalendarEvent).toHaveBeenCalledWith(added.id, 1)
    )
    await waitFor(() => expect(titles()).not.toContain(added.title))
    expect(shown(STOCK_COUNT.id).title).toBe("Stock count")
    expect(toasts.error).toHaveBeenCalledTimes(1)
  })

  it("keeps what a batch created when a later save may have landed", async () => {
    await renderCalendar()
    const added: CalEvent = {
      id: "ev-0004split",
      title: "Stock count (part three)",
      start: "2026-11-04T09:00:00+03:00",
      end: "2026-11-04T10:00:00+03:00",
    }
    api.createCalendarEvent.mockImplementationOnce(
      async (id: string, input: { title: string }) =>
        staffEvent(id, input.title, { version: 1 })
    )
    api.updateCalendarEvent.mockRejectedValueOnce(
      new TypeError("Failed to fetch")
    )

    const save = commit({
      type: "batch",
      changes: [
        {
          type: "update",
          id: STOCK_COUNT.id,
          patch: { title: "Stock count (part one)" },
          prev: shown(STOCK_COUNT.id),
        },
        { type: "add", event: added },
      ],
    })
    await act(async () => {
      await save.catch(() => undefined)
    })

    await expect(save).rejects.toBeInstanceOf(TypeError)
    await waitFor(() => expect(toasts.error).toHaveBeenCalledTimes(1))
    expect(api.removeCalendarEvent).not.toHaveBeenCalled()
  })

  it("sends the version from the last server payload", async () => {
    await renderCalendar()
    api.updateCalendarEvent.mockImplementation(
      async (id: string, input: { title: string }, expected: number) =>
        staffEvent(id, input.title, { version: expected + 1 })
    )

    await rename(STOCK_COUNT.id, "Stock count (shelves)")
    expect(api.updateCalendarEvent).toHaveBeenLastCalledWith(
      STOCK_COUNT.id,
      expect.objectContaining({ title: "Stock count (shelves)" }),
      3
    )

    // The reloaded range still says version 3; the save answered 4.
    await rename(STOCK_COUNT.id, "Stock count (all)")
    expect(api.updateCalendarEvent).toHaveBeenLastCalledWith(
      STOCK_COUNT.id,
      expect.objectContaining({ title: "Stock count (all)" }),
      4
    )
  })

  it("refuses to remove an event it has no version for, without a request", async () => {
    await renderCalendar()
    const unknown: CalEvent = {
      id: "ev-0009unknown",
      title: "Not loaded",
      start: "2026-11-05T09:00:00+03:00",
      end: "2026-11-05T10:00:00+03:00",
    }

    const removal = commit({ type: "remove", event: unknown })
    await act(async () => {
      await removal.catch(() => undefined)
    })

    await expect(removal).rejects.toSatisfy(
      (error: unknown) =>
        error instanceof CalendarPlanError && error.reason === "unknown_version"
    )
    expect(api.removeCalendarEvent).not.toHaveBeenCalled()
    expect(toasts.error).toHaveBeenCalledWith(
      "Someone else changed this event. The calendar now shows the latest version.",
      { id: "calendar-save" }
    )
  })

  it("undoes and redoes through kloq's own shortcuts", async () => {
    await renderCalendar()
    let version = 3
    api.updateCalendarEvent.mockImplementation(
      async (id: string, input: Partial<CalendarEventView>) => {
        version += 1
        const saved = staffEvent(id, "", { ...input, version })
        ranges["2026-11-01"] = rangeOf([saved])
        return saved
      }
    )
    await rename(STOCK_COUNT.id, "Full count")
    act(() => props().onUndo?.())
    await waitFor(() => expect(titles()).toEqual(["Stock count"]))
    act(() => props().onRedo?.())
    await waitFor(() => expect(titles()).toEqual(["Full count"]))
    await waitFor(() =>
      expect(api.updateCalendarEvent).toHaveBeenCalledTimes(3)
    )
  })

  it("keeps an edit that is still saving when the range changes", async () => {
    await renderCalendar()
    const saving = deferred<CalendarEventView>()
    api.updateCalendarEvent.mockReturnValueOnce(saving.promise)
    const save = rename(STOCK_COUNT.id, "Stock count (shelves)")

    showRange(DECEMBER)
    await waitFor(() => expect(titles()).toContain("Supplier visit"))
    // December's events from the server, plus the edit still on its way.
    expect(titles()).toEqual(["Supplier visit", "Stock count (shelves)"])

    await act(async () => {
      saving.resolve(
        staffEvent(STOCK_COUNT.id, "Stock count (shelves)", { version: 4 })
      )
      await save
    })
    // Saved and reloaded: December shows the server's events alone.
    await waitFor(() => expect(titles()).toEqual(["Supplier visit"]))
  })

  it("says so when the range has more events than it returns", async () => {
    ranges["2026-11-01"] = {
      ...rangeOf([STOCK_COUNT]),
      events_truncated: true,
    }
    await renderCalendar()
    await waitFor(() =>
      expect(toasts.info).toHaveBeenCalledWith(
        "Showing the first 2,000 events. Pick a shorter view for the rest.",
        { id: "calendar-events-truncated" }
      )
    )
  })
})

describe("CalendarWorkspace record dates", () => {
  const destination = {
    to: "/documents/$documentId",
    params: { documentId: "doc-1" },
  }

  it("opens the record once on a click", async () => {
    const user = userEvent.setup()
    await renderCalendar()

    await user.click(
      screen.getByRole("button", { name: "Invoice INV-0042 due" })
    )

    expect(navigate).toHaveBeenCalledTimes(1)
    expect(navigate).toHaveBeenCalledWith(destination)
  })

  it("opens the record once on Enter", async () => {
    const user = userEvent.setup()
    await renderCalendar()

    screen.getByRole("button", { name: "Invoice INV-0042 due" }).focus()
    await user.keyboard("{Enter}")

    expect(navigate).toHaveBeenCalledTimes(1)
    expect(navigate).toHaveBeenCalledWith(destination)
  })

  it("opens the record once from month, where kloq reports no click", async () => {
    const user = userEvent.setup()
    await renderCalendar({ view: "month" })
    expect(props().view).toBe("month")

    await user.click(
      screen.getByRole("button", { name: "Invoice INV-0042 due" })
    )

    expect(navigate).toHaveBeenCalledTimes(1)
    expect(navigate).toHaveBeenCalledWith(destination)
  })
})

function activityEntry(overrides: Partial<ActivityEntry> = {}): ActivityEntry {
  return {
    id: "sale:doc-7",
    kind: "sale",
    at: "2026-11-03T09:30:00Z",
    date: "2026-11-03",
    label: "INV-0007",
    party_name: "Noor Trading",
    actor_name: "Amal",
    location_name: "Main shop",
    backdated: false,
    target: { type: "document", id: "doc-7" },
    ...overrides,
  }
}

describe("CalendarWorkspace activity", () => {
  const SALES_CHIP = "app:activity:2026-11-03:sale"

  beforeEach(() => {
    api.fetchCalendarActivity.mockResolvedValue({
      days: [{ date: "2026-11-03", kind: "sale", count: 3 }],
    })
  })

  async function renderWithChip(initial: CalendarSearch = {}) {
    await renderCalendar(initial)
    await waitFor(() => expect(titles()).toContain("Sale · 3"))
  }

  function clickChip() {
    return userEvent.click(
      screen.getByText("Sale · 3", { selector: "[data-cal-event]" })
    )
  }

  it("opens the day's list from a row of kloq's +N more list", async () => {
    await renderWithChip()
    const row = document.createElement("button")
    row.dataset.calOverflowEvent = SALES_CHIP
    screen.getByText("Sale · 3").parentElement?.append(row)

    await userEvent.click(row)

    await waitFor(() =>
      expect(latestSearch).toMatchObject({
        day: "2026-11-03",
        activity: "sale",
      })
    )
    row.remove()
  })

  it("draws what happened before what is due, sales first", async () => {
    api.fetchCalendarActivity.mockResolvedValue({
      days: [
        { date: "2026-11-03", kind: "product_added", count: 2 },
        { date: "2026-11-03", kind: "sale", count: 3 },
      ],
    })
    await renderWithChip()

    const order = titles()
    expect(order.indexOf("Sale · 3")).toBeLessThan(
      order.indexOf("Product added · 2")
    )
    expect(order.indexOf("Product added · 2")).toBeLessThan(
      order.indexOf("Invoice INV-0042 due")
    )
  })

  it("shows each day's count as a read-only chip", async () => {
    await renderWithChip()

    expect(api.fetchCalendarActivity).toHaveBeenCalledWith(
      expect.any(String),
      expect.any(String),
      expect.anything()
    )
    expect(shown(SALES_CHIP)).toMatchObject({
      allDay: true,
      readOnly: true,
      start: "2026-11-03",
    })
  })

  it("opens the day's list from a chip, keeps the place, and links each row", async () => {
    api.fetchCalendarActivityDay.mockResolvedValue({
      entries: [activityEntry()],
      next_cursor: null,
    })
    await renderWithChip()

    await clickChip()

    expect(navigate).not.toHaveBeenCalled()
    expect(latestSearch).toMatchObject({ day: "2026-11-03", activity: "sale" })
    const row = await screen.findByRole("link", { name: /INV-0007/ })
    expect(row.getAttribute("href")).toBe("/documents/$documentId#doc-7")
    expect(row.textContent).toContain("Noor Trading")
    expect(row.textContent).toContain("Amal")
    expect(row.textContent).toContain("Main shop")
    expect(api.fetchCalendarActivityDay).toHaveBeenCalledWith(
      "2026-11-03",
      "sale",
      undefined,
      expect.anything()
    )
  })

  it("keeps kloq's event panel shut for a chip and a record date", async () => {
    await renderWithChip()
    const Panel = props().components?.EventPanel as
      | ((panel: EventPanelProps) => unknown)
      | undefined
    if (!Panel) throw new Error("The calendar passes no event panel.")
    const panelFor = (id: string) =>
      Panel({ event: { source: { id } } } as EventPanelProps)

    expect(panelFor(SALES_CHIP)).toBeNull()
    expect(panelFor("app:invoice_due:doc-1")).toBeNull()
    expect(panelFor(STOCK_COUNT.id)).not.toBeNull()
  })

  it("opens from the address, widens to everything and closes", async () => {
    api.fetchCalendarActivityDay.mockResolvedValue({
      entries: [activityEntry()],
      next_cursor: null,
    })
    await renderWithChip({ day: "2026-11-03", activity: "sale" })
    await screen.findByRole("link", { name: /INV-0007/ })

    await userEvent.click(
      screen.getByRole("button", { name: "Show everything on this day" })
    )
    expect(latestSearch.activity).toBe("all")
    await waitFor(() =>
      expect(api.fetchCalendarActivityDay).toHaveBeenCalledWith(
        "2026-11-03",
        undefined,
        undefined,
        expect.anything()
      )
    )
    expect(
      screen.queryByRole("button", { name: "Show everything on this day" })
    ).toBeNull()

    await userEvent.keyboard("{Escape}")
    await waitFor(() => expect(latestSearch.day).toBeUndefined())
    expect(latestSearch.activity).toBeUndefined()
  })

  it("lists a till without a link and names it by its kind", async () => {
    api.fetchCalendarActivityDay.mockResolvedValue({
      entries: [
        activityEntry({
          id: "till_opened:s-1",
          kind: "till_opened",
          label: "Till",
          party_name: null,
          target: null,
        }),
      ],
      next_cursor: null,
    })
    await renderWithChip({ day: "2026-11-03", activity: "all" })

    expect(await screen.findByText("Till opened")).toBeTruthy()
    expect(screen.queryByRole("link", { name: /Till opened/ })).toBeNull()
  })

  it("marks a backdated entry and loads the next page", async () => {
    api.fetchCalendarActivityDay.mockImplementation(
      async (_day: string, _kind: string, cursor: string | undefined) =>
        cursor
          ? {
              entries: [activityEntry({ id: "b", label: "INV-0008" })],
              next_cursor: null,
            }
          : {
              entries: [
                activityEntry({ backdated: true, at: "2026-11-05T09:30:00Z" }),
              ],
              next_cursor: "page-2",
            }
    )
    await renderWithChip({ day: "2026-11-03", activity: "sale" })

    expect(
      (await screen.findByRole("link", { name: /INV-0007/ })).textContent
    ).toMatch(/Recorded/)
    await userEvent.click(screen.getByRole("button", { name: "Show more" }))

    expect(await screen.findByRole("link", { name: /INV-0008/ })).toBeTruthy()
    expect(screen.queryByRole("button", { name: "Show more" })).toBeNull()
  })

  it("writes the day and view to the address", async () => {
    await renderCalendar({ date: "2026-11-03", view: "week" })
    expect(props().view).toBe("week")
    expect(props().date?.getDate()).toBe(3)

    act(() => props().onDateChange?.(new Date(2026, 10, 9)))
    act(() => props().onViewChange?.("month"))

    expect(latestSearch).toMatchObject({ date: "2026-11-09", view: "month" })
  })

  it("leaves the view to kloq until one is chosen", async () => {
    await renderCalendar()
    expect(props().view).toBeUndefined()
    expect(props().date).toBeUndefined()
  })

  it("paints in the app's colour scheme, and leaves it to kloq without one", async () => {
    await renderCalendar()
    expect(props().scheme).toBeUndefined()
    cleanup()
    kloq.props = null

    await renderCalendar({}, { theme: "dark" })
    expect(props().scheme).toBe("dark")
    document.documentElement.classList.remove("dark")
    window.localStorage.removeItem("theme")
  })

  it("says so when the counts cannot load, and retries both", async () => {
    api.fetchCalendarActivity.mockRejectedValue(new Error("offline"))
    await renderCalendar()

    await waitFor(() =>
      expect(toasts.error).toHaveBeenCalledWith(
        expect.any(String),
        expect.objectContaining({ id: "calendar-load" })
      )
    )

    api.fetchCalendarRange.mockClear()
    api.fetchCalendarActivity.mockClear()
    const [, options] = toasts.error.mock.calls.at(-1) as [
      string,
      { action: { onClick: () => void } },
    ]
    options.action.onClick()

    await waitFor(() => {
      expect(api.fetchCalendarRange).toHaveBeenCalled()
      expect(api.fetchCalendarActivity).toHaveBeenCalled()
    })
    // The retry failed too, so the message comes back for it.
    await waitFor(() => expect(loadToasts()).toBe(2))
  })
})

/** How many times the page said the calendar could not load. */
function loadToasts(): number {
  return toasts.error.mock.calls.filter(
    ([, options]) =>
      (options as { id?: string } | undefined)?.id === "calendar-load"
  ).length
}
