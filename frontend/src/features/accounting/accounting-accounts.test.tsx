import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { useState } from "react"
import { afterEach, describe, expect, it, vi } from "vite-plus/test"

import { SidebarProvider } from "@/components/ui/sidebar"
import type { Account } from "@/lib/types"
import { openToolbarSearch } from "@/test/toolbar-search"

import { AccountsRegister } from "./accounting-accounts"
import type { AccountingSearch } from "./accounting-views"

afterEach(() => {
  vi.unstubAllGlobals()
  window.localStorage.clear()
  window.sessionStorage.clear()
})

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  })
}

function account(values: Partial<Account> & Pick<Account, "id" | "code">) {
  return {
    name: values.id,
    nature: "asset",
    report_group: "current_assets",
    account_purpose: "",
    is_control: false,
    manual_posting_allowed: true,
    is_system: true,
    is_active: true,
    ...values,
  } satisfies Account
}

const CHART: Account[] = [
  account({ id: "rent", code: "6100", name: "Rent", nature: "expense" }),
  account({
    id: "cash",
    code: "1000",
    name: "Cash",
    account_purpose: "cash on hand",
  }),
  account({
    id: "ar",
    code: "1100",
    name: "Accounts receivable",
    account_purpose: "receivables",
    is_control: true,
    manual_posting_allowed: false,
  }),
  account({
    id: "sales",
    code: "4000",
    name: "Sales",
    nature: "revenue",
    report_group: "income",
    account_purpose: "sales",
  }),
]

/** The accounting route's search, kept in state as the router would. */
function AccountsHarness({
  onSearchChange,
}: {
  onSearchChange: (patch: Partial<AccountingSearch>) => void
}) {
  const [search, setSearch] = useState<AccountingSearch>({ view: "accounts" })
  const patch = (next: Partial<AccountingSearch>) => {
    onSearchChange(next)
    setSearch((current) => ({ ...current, ...next }))
  }
  return (
    <AccountsRegister
      search={search}
      onSearchChange={patch}
      onSearchPush={patch}
    />
  )
}

function renderAccounts(onSearchChange = vi.fn()) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string) =>
      input.endsWith("/api/accounts")
        ? json(CHART)
        : json({ error: { code: "not_found", message: input } }, 404)
    )
  )
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  render(
    <QueryClientProvider client={queryClient}>
      <SidebarProvider>
        <AccountsHarness onSearchChange={onSearchChange} />
      </SidebarProvider>
    </QueryClientProvider>
  )
  return onSearchChange
}

/** A register row's Open button: the account's name, then its code. */
const openRow = (name: string, code: string) => `Open ${name}, ${code}`

async function openButtons() {
  await screen.findAllByRole("button", {
    name: /^Open (Rent|Cash|Accounts|Sales)/,
  })
  return screen
    .getAllByRole("button", { name: /^Open (Rent|Cash|Accounts|Sales)/ })
    .map((button) => button.getAttribute("aria-label"))
}

describe("AccountsRegister", () => {
  it("lists the chart as a database table in code order, with every cell read only", async () => {
    renderAccounts()
    const table = await screen.findByRole("table", { name: "All accounts" })
    for (const header of ["Name", "Code", "Nature", "Purpose", "Control"]) {
      expect(
        within(table).getByRole("columnheader", {
          name: new RegExp(`^${header}`),
        })
      ).toBeInTheDocument()
    }
    expect(await openButtons()).toEqual([
      openRow("Cash", "1000"),
      openRow("Accounts receivable", "1100"),
      openRow("Sales", "4000"),
      openRow("Rent", "6100"),
    ])
    expect(within(table).getAllByText("Asset")).toHaveLength(2)
    // The API never changes a saved account: its name only shows.
    expect(within(table).getByDisplayValue("Cash")).toHaveAttribute("readonly")
    // Report group starts hidden; the viewer can show it.
    expect(
      within(table).queryByRole("columnheader", { name: /^Report group/ })
    ).not.toBeInTheDocument()
  })

  it("searches code, name and purpose and filters control accounts with a view", async () => {
    const user = userEvent.setup()
    renderAccounts()
    await screen.findByRole("button", { name: openRow("Cash", "1000") })

    const search = await openToolbarSearch(user, "Search accounts")
    await user.type(search, "receiv")
    // The search settles into the URL before the rows narrow.
    await waitFor(() => {
      expect(
        screen.queryByRole("button", { name: openRow("Cash", "1000") })
      ).not.toBeInTheDocument()
      expect(
        screen.getByRole("button", {
          name: openRow("Accounts receivable", "1100"),
        })
      ).toBeInTheDocument()
    })

    await user.clear(search)
    await user.type(search, "zzz")
    expect(await screen.findByText("No matching accounts")).toBeInTheDocument()
    await user.clear(search)

    await user.click(screen.getByRole("button", { name: "Control accounts" }))
    // The cleared search settles too, so wait for the view's rows.
    await waitFor(() => {
      expect(
        screen.queryByRole("button", { name: openRow("Cash", "1000") })
      ).not.toBeInTheDocument()
      expect(
        screen.getByRole("button", {
          name: openRow("Accounts receivable", "1100"),
        })
      ).toBeInTheDocument()
    })
  })

  it("asks for a new account from the toolbar and under the rows", async () => {
    const user = userEvent.setup()
    const onSearchChange = renderAccounts()
    await screen.findByRole("button", { name: openRow("Cash", "1000") })
    const asked = { task: "new-account", account: undefined }
    await user.click(screen.getByRole("button", { name: "New" }))
    expect(onSearchChange).toHaveBeenCalledWith(asked)
    onSearchChange.mockClear()
    await user.click(screen.getByRole("button", { name: "New account" }))
    expect(onSearchChange).toHaveBeenCalledWith(asked)
  })

  it("opens an account in the side peek, read only, and moves to the next row", async () => {
    const user = userEvent.setup()
    renderAccounts()
    await user.click(
      await screen.findByRole("button", { name: openRow("Cash", "1000") })
    )
    const peek = await screen.findByRole("complementary", {
      name: "Cash, account page",
    })
    expect(
      within(peek).getByRole("textbox", { name: "Account name" })
    ).toHaveAttribute("readonly")
    expect(
      within(peek).getByRole("list", { name: "Account properties" })
    ).toBeInTheDocument()
    expect(within(peek).getByRole("tab", { name: "Details" })).toBeVisible()
    await user.click(within(peek).getByRole("tab", { name: "Posting" }))
    expect(within(peek).getByText("Manual journals")).toBeInTheDocument()
    expect(within(peek).getByText("Allowed")).toBeInTheDocument()

    expect(
      within(peek).getByRole("button", { name: "Previous account" })
    ).toBeDisabled()
    await user.click(within(peek).getByRole("button", { name: "Next account" }))
    expect(
      await screen.findByRole("complementary", {
        name: "Accounts receivable, account page",
      })
    ).toBeInTheDocument()

    await user.click(
      within(
        screen.getByRole("complementary", {
          name: "Accounts receivable, account page",
        })
      ).getByRole("button", { name: "Close" })
    )
    await waitFor(() =>
      expect(
        screen.queryByRole("complementary", {
          name: "Accounts receivable, account page",
        })
      ).not.toBeInTheDocument()
    )
  })
})
