import { useState } from "react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, describe, expect, it, vi } from "vite-plus/test"

import { fetchCashSessions } from "@/lib/api"
import { keys } from "@/lib/query-keys"
import { EMPTY_SETTLEMENT, type SettlementDraft } from "@/lib/settlement"
import type { CashSessionView } from "@/lib/types"
import { SettlementFields } from "./settlement-fields"

vi.mock("@/lib/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/api")>()
  return { ...actual, fetchCashSessions: vi.fn() }
})

const fetchCashSessionsMock = vi.mocked(fetchCashSessions)

function session(id: string, openingCash = "100.00"): CashSessionView {
  return {
    id,
    status: "open",
    opened_by_user_id: "u1",
    opened_at: "2026-10-04T08:00:00Z",
    closed_at: null,
    opening_cash: openingCash,
    counted_cash: null,
    expected_cash: null,
    variance_amount: null,
    notes: "",
  }
}

function renderFields(initial: SettlementDraft = EMPTY_SETTLEMENT) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  const calls: SettlementDraft[] = []
  function Harness() {
    const [value, setValue] = useState(initial)
    return (
      <>
        <SettlementFields
          idPrefix="test"
          value={value}
          onChange={(next) => {
            calls.push(next)
            setValue(next)
          }}
          allowOnAccount
          showCashSession
        />
        <output data-testid="draft">{JSON.stringify(value)}</output>
      </>
    )
  }
  const view = render(
    <QueryClientProvider client={queryClient}>
      <Harness />
    </QueryClientProvider>
  )
  const draft = () =>
    JSON.parse(
      screen.getByTestId("draft").textContent ?? "{}"
    ) as SettlementDraft
  return { ...view, draft, queryClient, calls }
}

afterEach(() => {
  vi.resetAllMocks()
})

describe("SettlementFields tender validation", () => {
  it("leaves blank methods alone and warns on non-blank zero", async () => {
    fetchCashSessionsMock.mockResolvedValue([])
    renderFields()

    expect(screen.queryByRole("alert")).not.toBeInTheDocument()

    fireEvent.change(screen.getByLabelText("Cash QAR"), {
      target: { value: "0" },
    })
    fireEvent.blur(screen.getByLabelText("Cash QAR"))

    const cash = screen.getByLabelText("Cash QAR")
    expect(cash).toHaveAttribute("aria-invalid", "true")
    expect(cash).toHaveAccessibleDescription(/above zero/)
    expect(await screen.findByText(/above zero/)).toBeInTheDocument()
  })

  it("rejects negative and >2-decimal amounts, then recovers", async () => {
    fetchCashSessionsMock.mockResolvedValue([])
    renderFields()

    fireEvent.change(screen.getByLabelText("Bank transfer QAR"), {
      target: { value: "-5" },
    })
    fireEvent.blur(screen.getByLabelText("Bank transfer QAR"))
    expect(await screen.findByText(/above zero/)).toBeInTheDocument()

    fireEvent.change(screen.getByLabelText("Bank transfer QAR"), {
      target: { value: "1.234" },
    })
    expect(await screen.findByText(/up to 2 decimals/)).toBeInTheDocument()

    fireEvent.change(screen.getByLabelText("Bank transfer QAR"), {
      target: { value: "12.5" },
    })
    await waitFor(() =>
      expect(screen.queryByRole("alert")).not.toBeInTheDocument()
    )
    expect(screen.getByLabelText("Bank transfer QAR")).toHaveAttribute(
      "aria-invalid",
      "false"
    )
  })

  it("requires a terminal reference only for a positive card tender", async () => {
    fetchCashSessionsMock.mockResolvedValue([])
    renderFields()

    fireEvent.change(screen.getByLabelText("Card terminal QAR"), {
      target: { value: "10" },
    })
    fireEvent.blur(screen.getByLabelText("Card terminal QAR"))

    expect(
      await screen.findByText(
        "Terminal reference is required for a card payment."
      )
    ).toBeInTheDocument()
    expect(screen.getByLabelText("Terminal reference")).toHaveAttribute(
      "aria-invalid",
      "true"
    )

    fireEvent.change(screen.getByLabelText("Terminal reference"), {
      target: { value: "T-42" },
    })
    await waitFor(() =>
      expect(screen.queryByRole("alert")).not.toBeInTheDocument()
    )
  })

  it("does not demand a reference for blank or invalid card input", async () => {
    fetchCashSessionsMock.mockResolvedValue([])
    renderFields()

    fireEvent.blur(screen.getByLabelText("Terminal reference"))
    expect(screen.queryByRole("alert")).not.toBeInTheDocument()

    fireEvent.change(screen.getByLabelText("Card terminal QAR"), {
      target: { value: "0" },
    })
    fireEvent.blur(screen.getByLabelText("Card terminal QAR"))
    expect(await screen.findByText(/above zero/)).toBeInTheDocument()
    expect(
      screen.queryByText("Terminal reference is required for a card payment.")
    ).not.toBeInTheDocument()
  })
})

describe("SettlementFields cash session default", () => {
  it("auto-selects the only open till and keeps other draft fields", async () => {
    fetchCashSessionsMock.mockResolvedValue([session("s-1")])
    const { draft } = renderFields({ ...EMPTY_SETTLEMENT, cash: "25" })

    await waitFor(() => expect(draft().cash_session_id).toBe("s-1"))
    expect(draft().cash).toBe("25")
    expect(screen.getByText(/only open till is selected/)).toBeInTheDocument()
  })

  it("leaves a blank choice with several open tills plus a pick hint", async () => {
    fetchCashSessionsMock.mockResolvedValue([session("s-1"), session("s-2")])
    const { draft } = renderFields({ ...EMPTY_SETTLEMENT, cash: "25" })

    await screen.findByText(/choose which open till/i)
    expect(draft().cash_session_id).toBe("")
    expect(draft().cash).toBe("25")
    expect(screen.getByText(/can be saved without a till/)).toBeInTheDocument()
  })

  it("allows legacy cash with no open tills and no session error", async () => {
    fetchCashSessionsMock.mockResolvedValue([])
    const { draft } = renderFields({ ...EMPTY_SETTLEMENT, cash: "25" })

    await screen.findByText(/no open till/i)
    expect(draft().cash_session_id).toBe("")
    expect(screen.queryByRole("alert")).not.toBeInTheDocument()
  })

  it("async session load never clobbers tenders or a retained selection", async () => {
    let resolveSessions!: (value: CashSessionView[]) => void
    fetchCashSessionsMock.mockReturnValue(
      new Promise<CashSessionView[]>((resolve) => {
        resolveSessions = resolve
      })
    )
    const { draft } = renderFields({
      ...EMPTY_SETTLEMENT,
      cash: "25",
      card: "10",
      terminal_reference: "T-1",
      cash_session_id: "s-explicit",
    })

    resolveSessions([session("s-1"), session("s-2")])
    await screen.findByText(/not in the open list/i)
    expect(screen.getByText(/saved selection is kept/)).toBeInTheDocument()
    expect(draft()).toEqual({
      cash: "25",
      card: "10",
      terminal_reference: "T-1",
      bank: "",
      on_account: "",
      cash_session_id: "s-explicit",
    })
  })

  it("late sole session defaults a blank id from the latest edited draft", async () => {
    let resolveSessions!: (value: CashSessionView[]) => void
    fetchCashSessionsMock.mockReturnValue(
      new Promise<CashSessionView[]>((resolve) => {
        resolveSessions = resolve
      })
    )
    const { draft } = renderFields(EMPTY_SETTLEMENT)
    expect(screen.getByText(/loading open tills/i)).toBeInTheDocument()

    fireEvent.change(screen.getByLabelText("Cash QAR"), {
      target: { value: "25" },
    })
    fireEvent.change(screen.getByLabelText("Card terminal QAR"), {
      target: { value: "10" },
    })
    fireEvent.change(screen.getByLabelText("Terminal reference"), {
      target: { value: "T-1" },
    })
    fireEvent.change(screen.getByLabelText("Bank transfer QAR"), {
      target: { value: "3" },
    })

    resolveSessions([session("s-1")])
    await waitFor(() => expect(draft().cash_session_id).toBe("s-1"))
    expect(draft()).toEqual({
      cash: "25",
      card: "10",
      terminal_reference: "T-1",
      bank: "3",
      on_account: "",
      cash_session_id: "s-1",
    })
  })

  it("keeps a retained selection across list changes without claiming it", async () => {
    fetchCashSessionsMock.mockResolvedValue([session("s-old")])
    const { draft, queryClient } = renderFields({
      ...EMPTY_SETTLEMENT,
      cash_session_id: "s-old",
    })

    await screen.findByText(/only open till is selected/)
    expect(draft().cash_session_id).toBe("s-old")

    await act(async () => {
      queryClient.setQueryData(keys.cash, [session("s-new")])
    })
    await screen.findByText(/not in the open list/i)
    expect(screen.getByText(/saved selection is kept/)).toBeInTheDocument()
    expect(
      screen.queryByText(/only open till is selected/)
    ).not.toBeInTheDocument()
    expect(draft().cash_session_id).toBe("s-old")
  })

  it("lets the caller pick a till from several open sessions", async () => {
    const user = userEvent.setup()
    fetchCashSessionsMock.mockResolvedValue([
      session("s-1", "100.00"),
      session("s-2", "50.00"),
    ])
    const { draft } = renderFields({ ...EMPTY_SETTLEMENT, cash: "25" })

    await screen.findByText(/choose which open till/i)
    await user.click(screen.getByRole("combobox", { name: "Till" }))
    await user.click(await screen.findByRole("option", { name: /50\.00/ }))

    await waitFor(() => expect(draft().cash_session_id).toBe("s-2"))
    expect(draft().cash).toBe("25")
    expect(screen.getByText(/chosen till/)).toBeInTheDocument()
  })

  it("reports pending and failed till loads without claiming no open till", async () => {
    let resolveSessions!: (value: CashSessionView[]) => void
    fetchCashSessionsMock.mockReturnValue(
      new Promise<CashSessionView[]>((resolve) => {
        resolveSessions = resolve
      })
    )
    renderFields()
    expect(screen.getByText("Loading open tills.")).toBeInTheDocument()
    expect(screen.queryByText(/no open till/i)).not.toBeInTheDocument()
    resolveSessions([])
    await screen.findByText(/no open till/i)
  })

  it("reports a failed till load and recovers the hint on retry", async () => {
    fetchCashSessionsMock.mockRejectedValueOnce(new Error("sessions down"))
    fetchCashSessionsMock.mockResolvedValue([session("s-1")])
    const { draft, queryClient } = renderFields({
      ...EMPTY_SETTLEMENT,
      cash_session_id: "s-kept",
    })

    await screen.findByText(/till list unavailable/i)
    expect(screen.getByText(/saved selection is kept/)).toBeInTheDocument()
    expect(screen.queryByText(/no open till/i)).not.toBeInTheDocument()
    expect(draft().cash_session_id).toBe("s-kept")

    await act(async () => {
      await queryClient.refetchQueries()
    })
    await screen.findByText(/not in the open list/i)
    expect(draft().cash_session_id).toBe("s-kept")
  })

  it("marks a cached empty list unverified on failed refetch, then recovers", async () => {
    fetchCashSessionsMock.mockResolvedValue([])
    const { draft, queryClient } = renderFields({
      ...EMPTY_SETTLEMENT,
      cash: "25",
    })
    await screen.findByText(/no open till/i)

    fetchCashSessionsMock.mockRejectedValueOnce(new Error("refetch down"))
    await act(async () => {
      await queryClient.refetchQueries()
    })
    await screen.findByText(/till list unavailable/i)
    expect(screen.queryByText(/no open till/i)).not.toBeInTheDocument()
    expect(draft()).toEqual({ ...EMPTY_SETTLEMENT, cash: "25" })

    fetchCashSessionsMock.mockResolvedValue([])
    await act(async () => {
      await queryClient.refetchQueries()
    })
    await screen.findByText(/no open till/i)
    expect(draft().cash_session_id).toBe("")
  })

  it("marks a cached selected till unverified on failed refetch, then recovers", async () => {
    fetchCashSessionsMock.mockResolvedValue([session("s-old")])
    const { draft, queryClient } = renderFields({
      ...EMPTY_SETTLEMENT,
      cash: "25",
      cash_session_id: "s-old",
    })
    await screen.findByText(/only open till is selected/)

    fetchCashSessionsMock.mockRejectedValueOnce(new Error("refetch down"))
    await act(async () => {
      await queryClient.refetchQueries()
    })
    await screen.findByText(/till list unavailable/i)
    expect(screen.getByText(/saved selection is kept/)).toBeInTheDocument()
    expect(
      screen.queryByText(/only open till is selected/)
    ).not.toBeInTheDocument()
    expect(draft().cash_session_id).toBe("s-old")
    expect(draft().cash).toBe("25")

    fetchCashSessionsMock.mockResolvedValue([session("s-old")])
    await act(async () => {
      await queryClient.refetchQueries()
    })
    await screen.findByText(/only open till is selected/)
    expect(draft().cash_session_id).toBe("s-old")
  })

  it("blank id with one open till reports available, then defaults once", async () => {
    fetchCashSessionsMock.mockResolvedValue([session("s-1")])
    const onChange = vi.fn()
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    const initial = { ...EMPTY_SETTLEMENT, cash: "25", card: "10" }
    render(
      <QueryClientProvider client={queryClient}>
        <SettlementFields
          idPrefix="avail"
          value={initial}
          onChange={onChange}
          allowOnAccount
          showCashSession
        />
      </QueryClientProvider>
    )

    await screen.findByText(
      "One open till is available. Cash can be saved without a till."
    )
    expect(
      screen.queryByText(
        /only open till is selected|cash will post against it/i
      )
    ).not.toBeInTheDocument()
    await waitFor(() =>
      expect(onChange).toHaveBeenCalledWith({
        ...initial,
        cash_session_id: "s-1",
      })
    )
    expect(onChange).toHaveBeenCalledTimes(1)
  })

  it("keeps an explicitly picked till when a refetch unmounts its option", async () => {
    const user = userEvent.setup()
    fetchCashSessionsMock.mockResolvedValue([
      session("s-old", "100.00"),
      session("s-new", "50.00"),
    ])
    const { draft, queryClient, calls } = renderFields({
      ...EMPTY_SETTLEMENT,
      cash: "25",
      card: "10",
      terminal_reference: "T-1",
    })

    await screen.findByText(/choose which open till/i)
    await user.click(screen.getByRole("combobox", { name: "Till" }))
    await user.click(await screen.findByRole("option", { name: /100\.00/ }))
    await waitFor(() => expect(draft().cash_session_id).toBe("s-old"))
    calls.length = 0

    fetchCashSessionsMock.mockResolvedValue([session("s-new")])
    await act(async () => {
      await queryClient.refetchQueries()
    })
    await screen.findByText(/not in the open list/i)
    expect(screen.getByText(/saved selection is kept/)).toBeInTheDocument()
    expect(calls.every((call) => call.cash_session_id !== "")).toBe(true)
    expect(draft()).toEqual({
      cash: "25",
      card: "10",
      terminal_reference: "T-1",
      bank: "",
      on_account: "",
      cash_session_id: "s-old",
    })
  })

  it("keeps the control controlled: edits change only their own field", async () => {
    fetchCashSessionsMock.mockResolvedValue([])
    const { draft } = renderFields({ ...EMPTY_SETTLEMENT, cash: "25" })

    fireEvent.change(screen.getByLabelText("Bank transfer QAR"), {
      target: { value: "7" },
    })
    expect(draft().bank).toBe("7")
    expect(draft().cash).toBe("25")
  })

  it("stays labelled in RTL without new posting requirements", async () => {
    fetchCashSessionsMock.mockResolvedValue([session("s-1"), session("s-2")])
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    render(
      <QueryClientProvider client={queryClient}>
        <div dir="rtl">
          <SettlementFields
            idPrefix="rtl"
            value={EMPTY_SETTLEMENT}
            onChange={() => undefined}
            allowOnAccount
            showCashSession
          />
        </div>
      </QueryClientProvider>
    )

    expect(await screen.findByLabelText("Cash QAR")).toBeInTheDocument()
    expect(screen.getByLabelText("Card terminal QAR")).toBeInTheDocument()
    expect(screen.getByLabelText("Terminal reference")).toBeInTheDocument()
    expect(
      await screen.findByText(/can be saved without a till/)
    ).toBeInTheDocument()
  })
})

describe("SettlementFields Qatar times", () => {
  it("shows the till opening across Qatar midnight with no seconds", async () => {
    fetchCashSessionsMock.mockResolvedValue([
      { ...session("qatar-till"), opened_at: "2026-10-09T23:46:29Z" },
    ])
    renderFields()
    const till = screen.getByRole("combobox", { name: "Till" })
    await waitFor(() =>
      expect(till).toHaveTextContent("Open · QAR 100.00 · 10 Oct 2026, 02:46")
    )
    expect(till).not.toHaveTextContent("2026-10-09")
  })
})
