import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, describe, expect, it, vi } from "vite-plus/test"

import { PeriodsPanel } from "./accounting-periods"
import { suggestedPeriod } from "./suggested-period"

afterEach(() => {
  vi.unstubAllGlobals()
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

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

function renderPeriods(props?: { onBusyChange?: (busy: boolean) => void }) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  return render(
    <QueryClientProvider client={queryClient}>
      <PeriodsPanel onBusyChange={props?.onBusyChange} />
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
  const calls: { method: string; url: string }[] = []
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
      if (override) return override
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

function postCalls(calls: { method: string; url: string }[], suffix: string) {
  return calls.filter(
    (call) => call.method === "POST" && call.url.endsWith(suffix)
  )
}

async function openCreateForm(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole("button", { name: "Open books" }))
  expect(screen.getByRole("region", { name: "Open books" })).toBeInTheDocument()
}

async function fillCreateForm(
  user: ReturnType<typeof userEvent.setup>,
  values: { name: string; start: string; end: string }
) {
  // The form starts with a suggested year; replace it.
  await waitFor(() => expect(screen.getByLabelText("Name")).not.toHaveValue(""))
  for (const [label, value] of [
    ["Name", values.name],
    ["Starts", values.start],
    ["Ends", values.end],
  ] as const) {
    await user.clear(screen.getByLabelText(label))
    if (value) await user.type(screen.getByLabelText(label), value)
  }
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

  it("suggests this Qatar year when nothing covers it", () => {
    expect(suggestedPeriod([], october)).toEqual({
      name: "2026",
      start: "2026-01-01",
      end: "2026-12-31",
    })
  })

  it("uses the Qatar year on New Year's Eve in UTC", () => {
    expect(suggestedPeriod([], new Date("2026-12-31T22:00:00Z")).name).toBe(
      "2027"
    )
  })

  it("skips years an existing period overlaps", () => {
    expect(
      suggestedPeriod(
        [
          year("2026", "2026-01-01", "2026-12-31"),
          year("Jan 2027", "2027-01-01", "2027-01-31"),
        ],
        october
      )
    ).toEqual({ name: "2028", start: "2028-01-01", end: "2028-12-31" })
  })

  it("fills the free part of this year so the books cover today", () => {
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

  it("counts closed periods as taken", () => {
    expect(
      suggestedPeriod(
        [{ ...year("2026", "2026-01-01", "2026-12-31"), status: "closed" }],
        october
      ).name
    ).toBe("2027")
  })

  it("suggests nothing when every year ahead is taken", () => {
    expect(
      suggestedPeriod([year("All", "2026-01-01", "2099-12-31")], october)
    ).toEqual({ name: "", start: "", end: "" })
  })

  it("waits for the list before suggesting", () => {
    expect(suggestedPeriod(undefined, october)).toEqual({
      name: "",
      start: "",
      end: "",
    })
  })
})

describe("PeriodsPanel", () => {
  it("explains the books and prefills the next free year", async () => {
    setupApi({
      periods: [
        {
          id: "per-year",
          name: "2026",
          starts_on: "2026-01-01",
          ends_on: "2026-12-31",
          status: "open",
        },
      ],
    })
    const user = userEvent.setup()
    renderPeriods()
    expect(
      screen.getByText(/dates your books are open for/)
    ).toBeInTheDocument()
    await screen.findByText("2026")
    await openCreateForm(user)
    const expected = suggestedPeriod([
      {
        id: "per-year",
        name: "2026",
        starts_on: "2026-01-01",
        ends_on: "2026-12-31",
        status: "open",
      },
    ])
    expect(screen.getByLabelText("Name")).toHaveValue(expected.name)
    expect(screen.getByLabelText("Starts")).toHaveValue(expected.start)
    expect(screen.getByLabelText("Ends")).toHaveValue(expected.end)
  })
})

describe("PeriodsPanel guards", () => {
  it("rejects a blank period name before any request and keeps the draft", async () => {
    const user = userEvent.setup()
    const calls = setupApi({ periods: basePeriods() })
    renderPeriods()
    await screen.findByText("January")
    await openCreateForm(user)
    await fillCreateForm(user, {
      name: "   ",
      start: "2026-02-01",
      end: "2026-02-28",
    })
    await user.click(screen.getByRole("button", { name: "Open the books" }))
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Period name is required"
    )
    expect(postCalls(calls, "/api/periods")).toHaveLength(0)
    expect(screen.getByLabelText("Starts")).toHaveValue("2026-02-01")
    expect(
      screen.getByRole("region", { name: "Open books" })
    ).toBeInTheDocument()
  })

  it("rejects an end date before the start date before any request", async () => {
    const user = userEvent.setup()
    const calls = setupApi({ periods: basePeriods() })
    renderPeriods()
    await screen.findByText("January")
    await openCreateForm(user)
    await fillCreateForm(user, {
      name: "February",
      start: "2026-02-28",
      end: "2026-02-01",
    })
    await user.click(screen.getByRole("button", { name: "Open the books" }))
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "End date must be on or after the start date"
    )
    expect(postCalls(calls, "/api/periods")).toHaveLength(0)
  })

  it("shows the server create error and retains the draft for recovery", async () => {
    const user = userEvent.setup()
    const state = { periods: basePeriods() }
    const calls = setupApi({
      periods: state.periods,
      postPeriods: (url) => {
        if (url.endsWith("/api/periods")) {
          return json(
            { error: { code: "overlap", message: "Overlaps January" } },
            422
          )
        }
        return null
      },
    })
    renderPeriods()
    await screen.findByText("January")
    await openCreateForm(user)
    await fillCreateForm(user, {
      name: "Overlap",
      start: "2026-01-15",
      end: "2026-02-15",
    })
    await user.click(screen.getByRole("button", { name: "Open the books" }))
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Overlaps January"
    )
    expect(postCalls(calls, "/api/periods")).toHaveLength(1)
    expect(screen.getByLabelText("Name")).toHaveValue("Overlap")
    expect(
      screen.getByRole("region", { name: "Open books" })
    ).toBeInTheDocument()
  })

  it("sends one create on double press, locks Cancel, then invalidates", async () => {
    const user = userEvent.setup()
    const gate = deferred<Response>()
    const state = { periods: basePeriods() }
    const calls = setupApi({
      periods: state.periods,
      postPeriods: (url) =>
        url.endsWith("/api/periods") ? gate.promise : null,
    })
    renderPeriods()
    await screen.findByText("January")
    await openCreateForm(user)
    await fillCreateForm(user, {
      name: "February",
      start: "2026-02-01",
      end: "2026-02-28",
    })
    const openButton = screen.getByRole("button", { name: "Open the books" })
    await user.click(openButton)
    await user.click(openButton)
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Opening…" })).toBeDisabled()
    )
    expect(screen.getByRole("button", { name: "Cancel" })).toBeDisabled()
    gate.resolve(
      json({
        id: "per-new",
        name: "February",
        starts_on: "2026-02-01",
        ends_on: "2026-02-28",
        status: "open",
      })
    )
    await waitFor(() =>
      expect(
        screen.queryByRole("region", { name: "Open books" })
      ).not.toBeInTheDocument()
    )
    expect(postCalls(calls, "/api/periods")).toHaveLength(1)
    await waitFor(() =>
      expect(
        calls.filter(
          (call) => call.method === "GET" && call.url.endsWith("/api/periods")
        ).length
      ).toBeGreaterThan(1)
    )
  })

  it("keeps the close confirmation open on server failure", async () => {
    const user = userEvent.setup()
    const state = { periods: basePeriods() }
    setupApi({
      periods: state.periods,
      postPeriods: (url) =>
        url.endsWith("/api/periods/per-open/close")
          ? json(
              { error: { code: "has_draft", message: "Period has drafts" } },
              422
            )
          : null,
    })
    renderPeriods()
    await screen.findByText("January")
    await user.click(screen.getByRole("button", { name: "Close" }))
    const dialog = await screen.findByRole("alertdialog")
    await user.click(
      within(dialog).getByRole("button", { name: "Close the books" })
    )
    expect(await within(dialog).findByRole("alert")).toHaveTextContent(
      "Period has drafts"
    )
    expect(screen.getByRole("alertdialog")).toBeInTheDocument()
    expect(screen.getByText("January")).toBeInTheDocument()
  })

  it("sends one close on double press and blocks Cancel while pending", async () => {
    const user = userEvent.setup()
    const gate = deferred<Response>()
    const state = { periods: basePeriods() }
    const calls = setupApi({
      periods: state.periods,
      postPeriods: (url) =>
        url.endsWith("/api/periods/per-open/close") ? gate.promise : null,
    })
    renderPeriods()
    await screen.findByText("January")
    await user.click(screen.getByRole("button", { name: "Close" }))
    const dialog = await screen.findByRole("alertdialog")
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
    gate.resolve(json({ ...state.periods[0], status: "closed" }))
    await waitFor(() =>
      expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument()
    )
    expect(postCalls(calls, "/api/periods/per-open/close")).toHaveLength(1)
  })

  it("closes a period only after the server result and refreshes the list", async () => {
    const user = userEvent.setup()
    const state = { periods: basePeriods() }
    const calls = setupApi({ periods: state.periods })
    renderPeriods()
    await screen.findByText("January")
    await user.click(screen.getByRole("button", { name: "Close" }))
    const dialog = await screen.findByRole("alertdialog")
    await user.click(
      within(dialog).getByRole("button", { name: "Close the books" })
    )
    await waitFor(() =>
      expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument()
    )
    await waitFor(() =>
      expect(
        calls.filter(
          (call) => call.method === "GET" && call.url.endsWith("/api/periods")
        ).length
      ).toBeGreaterThan(1)
    )
  })

  it("shows the reopen server error inline and lets staff retry", async () => {
    const user = userEvent.setup()
    let attempts = 0
    const state = { periods: basePeriods() }
    setupApi({
      periods: state.periods,
      postPeriods: (url) => {
        if (url.endsWith("/api/periods/per-closed/reopen")) {
          attempts += 1
          if (attempts === 1) {
            return json(
              {
                error: {
                  code: "locked",
                  message: "Reopen temporarily unavailable",
                },
              },
              422
            )
          }
        }
        return null
      },
    })
    renderPeriods()
    await screen.findByText("December")
    await user.click(screen.getByRole("button", { name: "Reopen" }))
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Reopen temporarily unavailable"
    )
    expect(screen.getByRole("button", { name: "Reopen" })).toBeEnabled()
    await user.click(screen.getByRole("button", { name: "Reopen" }))
    await waitFor(() => expect(attempts).toBe(2))
  })

  it("sends one reopen on double press and refreshes after success", async () => {
    const user = userEvent.setup()
    const gate = deferred<Response>()
    const state = { periods: basePeriods() }
    const calls = setupApi({
      periods: state.periods,
      postPeriods: (url) =>
        url.endsWith("/api/periods/per-closed/reopen") ? gate.promise : null,
    })
    renderPeriods()
    await screen.findByText("December")
    const reopen = screen.getByRole("button", { name: "Reopen" })
    await user.click(reopen)
    await user.click(reopen)
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Reopening…" })).toBeDisabled()
    )
    gate.resolve(json({ ...state.periods[1], status: "open" }))
    await waitFor(() =>
      expect(
        calls.filter(
          (call) => call.method === "GET" && call.url.endsWith("/api/periods")
        ).length
      ).toBeGreaterThan(1)
    )
    expect(postCalls(calls, "/api/periods/per-closed/reopen")).toHaveLength(1)
  })

  it("locks create inputs while the request is pending", async () => {
    const user = userEvent.setup()
    const gate = deferred<Response>()
    setupApi({
      periods: basePeriods(),
      postPeriods: (url) =>
        url.endsWith("/api/periods") ? gate.promise : null,
    })
    renderPeriods()
    await screen.findByText("January")
    await openCreateForm(user)
    await fillCreateForm(user, {
      name: "February",
      start: "2026-02-01",
      end: "2026-02-28",
    })
    await user.click(screen.getByRole("button", { name: "Open the books" }))
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Opening…" })).toBeDisabled()
    )
    expect(screen.getByLabelText("Name")).toBeDisabled()
    expect(screen.getByLabelText("Starts")).toBeDisabled()
    expect(screen.getByLabelText("Ends")).toBeDisabled()
    gate.resolve(
      json({
        id: "per-new",
        name: "February",
        starts_on: "2026-02-01",
        ends_on: "2026-02-28",
        status: "open",
      })
    )
    await waitFor(() =>
      expect(
        screen.queryByRole("region", { name: "Open books" })
      ).not.toBeInTheDocument()
    )
  })

  it("keeps the close dialog open on Escape while pending", async () => {
    const user = userEvent.setup()
    const gate = deferred<Response>()
    const state = { periods: basePeriods() }
    setupApi({
      periods: state.periods,
      postPeriods: (url) =>
        url.endsWith("/api/periods/per-open/close") ? gate.promise : null,
    })
    renderPeriods()
    await screen.findByText("January")
    await user.click(screen.getByRole("button", { name: "Close" }))
    const dialog = await screen.findByRole("alertdialog")
    await user.click(
      within(dialog).getByRole("button", { name: "Close the books" })
    )
    await waitFor(() =>
      expect(
        within(dialog).getByRole("button", { name: "Closing…" })
      ).toBeDisabled()
    )
    await user.keyboard("{Escape}")
    expect(screen.getByRole("alertdialog")).toBeInTheDocument()
    gate.resolve(json({ ...state.periods[0], status: "closed" }))
    await waitFor(() =>
      expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument()
    )
  })

  it("dismisses the close dialog with Cancel after a rejection", async () => {
    const user = userEvent.setup()
    const state = { periods: basePeriods() }
    setupApi({
      periods: state.periods,
      postPeriods: (url) =>
        url.endsWith("/api/periods/per-open/close")
          ? json(
              { error: { code: "has_draft", message: "Period has drafts" } },
              422
            )
          : null,
    })
    renderPeriods()
    await screen.findByText("January")
    await user.click(screen.getByRole("button", { name: "Close" }))
    const dialog = await screen.findByRole("alertdialog")
    await user.click(
      within(dialog).getByRole("button", { name: "Close the books" })
    )
    await within(dialog).findByRole("alert")
    await user.click(within(dialog).getByRole("button", { name: "Cancel" }))
    await waitFor(() =>
      expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument()
    )
    await user.click(screen.getByRole("button", { name: "Close" }))
    const reopened = await screen.findByRole("alertdialog")
    expect(within(reopened).queryByRole("alert")).not.toBeInTheDocument()
  })

  it("disables every Reopen button while one reopen is pending", async () => {
    const user = userEvent.setup()
    const gate = deferred<Response>()
    const state = {
      periods: [
        ...basePeriods(),
        {
          id: "per-closed-2",
          name: "November",
          starts_on: "2025-11-01",
          ends_on: "2025-11-30",
          status: "closed",
        },
      ],
    }
    const calls = setupApi({
      periods: state.periods,
      postPeriods: (url) =>
        url.endsWith("/api/periods/per-closed/reopen") ? gate.promise : null,
    })
    renderPeriods()
    await screen.findByText("November")
    const buttons = screen.getAllByRole("button", { name: "Reopen" })
    expect(buttons).toHaveLength(2)
    await user.click(buttons[0])
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Reopening…" })).toBeDisabled()
    )
    for (const button of screen.getAllByRole("button", {
      name: /Reopen/,
    })) {
      expect(button).toBeDisabled()
    }
    gate.resolve(json({ ...state.periods[1], status: "open" }))
    await waitFor(() =>
      expect(
        calls.filter(
          (call) => call.method === "GET" && call.url.endsWith("/api/periods")
        ).length
      ).toBeGreaterThan(1)
    )
    expect(postCalls(calls, "/api/periods/per-closed/reopen")).toHaveLength(1)
  })

  it("reports aggregate pending through onBusyChange", async () => {
    const user = userEvent.setup()
    const gate = deferred<Response>()
    const busyLog: boolean[] = []
    setupApi({
      periods: basePeriods(),
      postPeriods: (url) =>
        url.endsWith("/api/periods") ? gate.promise : null,
    })
    renderPeriods({ onBusyChange: (busy) => busyLog.push(busy) })
    await screen.findByText("January")
    await openCreateForm(user)
    await fillCreateForm(user, {
      name: "February",
      start: "2026-02-01",
      end: "2026-02-28",
    })
    await user.click(screen.getByRole("button", { name: "Open the books" }))
    await waitFor(() => expect(busyLog).toContain(true))
    gate.resolve(
      json({
        id: "per-new",
        name: "February",
        starts_on: "2026-02-01",
        ends_on: "2026-02-28",
        status: "open",
      })
    )
    await waitFor(() => expect(busyLog.at(-1)).toBe(false))
  })

  it("blocks create submit while a reopen is pending and keeps the draft", async () => {
    const user = userEvent.setup()
    const gate = deferred<Response>()
    const state = { periods: basePeriods() }
    const calls = setupApi({
      periods: state.periods,
      postPeriods: (url) =>
        url.endsWith("/api/periods/per-closed/reopen") ? gate.promise : null,
    })
    renderPeriods()
    await screen.findByText("January")
    await openCreateForm(user)
    await fillCreateForm(user, {
      name: "February",
      start: "2026-02-01",
      end: "2026-02-28",
    })
    await user.click(screen.getByRole("button", { name: "Reopen" }))
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Reopening…" })).toBeDisabled()
    )
    const submit = screen.getByRole("button", { name: "Open the books" })
    expect(submit).toBeDisabled()
    expect(screen.getByLabelText("Name")).toBeDisabled()
    await user.click(submit)
    expect(postCalls(calls, "/api/periods")).toHaveLength(0)
    expect(screen.getByLabelText("Name")).toHaveValue("February")
    expect(screen.getByLabelText("Starts")).toHaveValue("2026-02-01")
    expect(screen.getByLabelText("Ends")).toHaveValue("2026-02-28")
    gate.resolve(json({ ...state.periods[1], status: "open" }))
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Open the books" })
      ).toBeEnabled()
    )
    expect(postCalls(calls, "/api/periods")).toHaveLength(0)
    expect(screen.getByLabelText("Name")).toHaveValue("February")
  })
})
