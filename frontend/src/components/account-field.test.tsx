import { useState } from "react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { act, render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, describe, expect, it, vi } from "vite-plus/test"

import { fetchAccounts } from "@/lib/api"
import { keys } from "@/lib/query-keys"
import type { Account } from "@/lib/types"
import { AccountField } from "./account-field"

vi.mock("@/lib/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/api")>()
  return { ...actual, fetchAccounts: vi.fn() }
})

const fetchAccountsMock = vi.mocked(fetchAccounts)

function account(id: string, overrides: Partial<Account> = {}): Account {
  return {
    id,
    code: "6100",
    name: "Shop expense",
    nature: "expense",
    report_group: "opex",
    account_purpose: "general",
    is_control: false,
    manual_posting_allowed: true,
    is_system: false,
    is_active: true,
    ...overrides,
  }
}

function renderAccountField({
  initialValue = "",
  manualOnly = false,
  filter,
}: {
  initialValue?: string
  manualOnly?: boolean
  filter?: (account: Account) => boolean
} = {}) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  const changes: string[] = []
  function Harness() {
    const [value, setValue] = useState(initialValue)
    return (
      <>
        <AccountField
          id="account-test"
          label="Expense account"
          value={value}
          manualOnly={manualOnly}
          filter={filter}
          onChange={(nextValue) => {
            changes.push(nextValue)
            setValue(nextValue)
          }}
        />
        <output data-testid="selected-account">{value}</output>
      </>
    )
  }
  render(
    <QueryClientProvider client={queryClient}>
      <Harness />
    </QueryClientProvider>
  )
  return { queryClient, changes }
}

afterEach(() => {
  vi.resetAllMocks()
})

describe("AccountField prerequisite recovery", () => {
  it("distinguishes pending accounts from a successful empty directory", async () => {
    let finishLoading!: (accounts: Account[]) => void
    fetchAccountsMock.mockImplementation(
      () => new Promise((resolve) => (finishLoading = resolve))
    )
    renderAccountField()
    expect(screen.getByText("Loading accounts.")).toBeInTheDocument()
    expect(
      screen.getByRole("combobox", { name: "Expense account" })
    ).toBeDisabled()
    expect(
      screen.queryByText(/No accounts were returned/)
    ).not.toBeInTheDocument()

    await act(async () => finishLoading([]))
    expect(
      await screen.findByText(/No accounts were returned/)
    ).toBeInTheDocument()
    expect(screen.queryByText("Loading accounts.")).not.toBeInTheDocument()
    expect(
      screen.queryByRole("button", { name: "Try again" })
    ).not.toBeInTheDocument()
  })

  it("offers targeted GET retry on initial failure without clearing the chosen ID", async () => {
    const user = userEvent.setup()
    fetchAccountsMock
      .mockRejectedValueOnce(new Error("Network unavailable"))
      .mockResolvedValueOnce([account("expense-a")])
    const { changes } = renderAccountField({
      initialValue: "expense-a",
      manualOnly: true,
    })

    expect(
      await screen.findByText("Account choices unavailable")
    ).toBeInTheDocument()
    expect(
      screen.queryByText(/No accounts were returned/)
    ).not.toBeInTheDocument()
    expect(screen.getByTestId("selected-account")).toHaveTextContent(
      "expense-a"
    )
    expect(screen.getByText("expense-a", { selector: "bdi" })).toHaveAttribute(
      "dir",
      "ltr"
    )
    await user.click(screen.getByRole("button", { name: "Try again" }))
    await waitFor(() =>
      expect(
        screen.getByRole("combobox", { name: "Expense account" })
      ).toBeEnabled()
    )
    expect(fetchAccountsMock).toHaveBeenCalledTimes(2)
    expect(screen.getByRole("combobox")).toHaveTextContent("6100 Shop expense")
    expect(changes).toEqual([])
  })

  it("retains a cached chosen account through failed refetch and retry", async () => {
    const user = userEvent.setup()
    fetchAccountsMock.mockResolvedValueOnce([account("expense-a")])
    const { queryClient, changes } = renderAccountField({
      initialValue: "expense-a",
    })
    await waitFor(() =>
      expect(screen.getByRole("combobox")).toHaveTextContent(
        "6100 Shop expense"
      )
    )
    fetchAccountsMock.mockRejectedValueOnce(new Error("Refresh failed"))
    await act(async () =>
      queryClient.refetchQueries({ queryKey: keys.accounts })
    )
    expect(
      await screen.findByText("Account choices unavailable")
    ).toBeInTheDocument()
    expect(screen.getByRole("combobox")).toBeDisabled()
    expect(screen.getByTestId("selected-account")).toHaveTextContent(
      "expense-a"
    )
    fetchAccountsMock.mockResolvedValueOnce([account("expense-a")])
    await user.click(screen.getByRole("button", { name: "Try again" }))
    await waitFor(() => expect(screen.getByRole("combobox")).toBeEnabled())
    expect(screen.getByTestId("selected-account")).toHaveTextContent(
      "expense-a"
    )
    expect(changes).toEqual([])
  })

  it("preserves both manual-posting and caller filters while allowing an explicit choice", async () => {
    const user = userEvent.setup()
    fetchAccountsMock.mockResolvedValue([
      account("control", {
        name: "Control account",
        is_control: true,
        manual_posting_allowed: false,
      }),
      account("asset", { name: "Asset account", nature: "asset" }),
      account("expense-a"),
    ])
    const { changes } = renderAccountField({
      manualOnly: true,
      filter: (candidate) => candidate.nature === "expense",
    })
    await waitFor(() => expect(screen.getByRole("combobox")).toBeEnabled())
    await user.click(screen.getByRole("combobox"))
    expect(
      screen.queryByRole("option", { name: /Control account/ })
    ).not.toBeInTheDocument()
    expect(
      screen.queryByRole("option", { name: /Asset account/ })
    ).not.toBeInTheDocument()
    await user.click(
      await screen.findByRole("option", { name: "6100 Shop expense" })
    )
    expect(screen.getByTestId("selected-account")).toHaveTextContent(
      "expense-a"
    )
    expect(changes).toEqual(["expense-a"])
  })

  it("distinguishes no manual accounts from no accounts matching the caller filter", async () => {
    fetchAccountsMock.mockResolvedValue([
      account("control", { manual_posting_allowed: false }),
    ])
    const { queryClient } = renderAccountField({
      manualOnly: true,
      filter: (candidate) => candidate.nature === "asset",
    })
    expect(
      await screen.findByText(/No accounts can be used for manual entries/)
    ).toBeInTheDocument()
    await act(async () =>
      queryClient.setQueryData(keys.accounts, [account("expense-a")])
    )
    expect(
      await screen.findByText(/No accounts match this field's requirements/)
    ).toBeInTheDocument()
    expect(
      screen.queryByText(/No accounts can be used for manual entries/)
    ).not.toBeInTheDocument()
  })

  it("does not treat selected-option unmount as staff intent to clear or replace it", async () => {
    const user = userEvent.setup()
    fetchAccountsMock.mockResolvedValue([
      account("expense-a"),
      account("expense-b", { code: "6200", name: "Other expense" }),
    ])
    const { queryClient, changes } = renderAccountField({
      initialValue: "expense-a",
    })
    await waitFor(() =>
      expect(screen.getByRole("combobox")).toHaveTextContent(
        "6100 Shop expense"
      )
    )
    await user.click(screen.getByRole("combobox"))
    await screen.findByRole("option", { name: "6100 Shop expense" })
    await act(async () =>
      queryClient.setQueryData(keys.accounts, [
        account("expense-b", { code: "6200", name: "Other expense" }),
      ])
    )
    expect(
      await screen.findByText(/It is not in the current choices/)
    ).toBeInTheDocument()
    expect(screen.getByTestId("selected-account")).toHaveTextContent(
      "expense-a"
    )
    expect(changes).toEqual([])
    await user.keyboard("{Escape}")
    await user.click(screen.getByRole("combobox"))
    await user.click(
      await screen.findByRole("option", { name: "6200 Other expense" })
    )
    expect(screen.getByTestId("selected-account")).toHaveTextContent(
      "expense-b"
    )
    expect(changes).toEqual(["expense-b"])
  })
})
